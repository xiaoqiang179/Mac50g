// Report one ARM function, its callers/callees, and selected MMIO constants.
//@category Mac50g

import ghidra.app.decompiler.DecompInterface;
import ghidra.app.decompiler.DecompileResults;
import ghidra.app.script.GhidraScript;
import ghidra.program.model.address.Address;
import ghidra.program.model.listing.Function;
import ghidra.program.model.listing.FunctionIterator;
import ghidra.program.model.listing.Instruction;
import ghidra.program.model.listing.InstructionIterator;
import ghidra.program.model.listing.Listing;
import ghidra.program.model.scalar.Scalar;
import ghidra.program.model.symbol.Reference;
import ghidra.program.model.symbol.ReferenceIterator;

import java.util.LinkedHashSet;
import java.util.Set;

public class HP50gFunctionReport extends GhidraScript {
    private static final long DEFAULT_ADDRESS = 0x00008eb0L;
    private static final int DEFAULT_DEPTH = 4;
    private static final long[] INTERESTING_CONSTANTS = {
        0x5a000000L, // S3C2410 SDI base
        0x07e00000L, // firmware virtual mapping for S3C2410 SDI
        0x08000000L, // SRAM base; boot vectors indirect through this block
        0x08003340L, // Saturn CPU state
        0x08003c4cL, // Saturn A
        0x08003c54L, // Saturn B
        0x08003c5cL, // Saturn C
        0x08003c64L, // Saturn D
        0x08003c94L, // Saturn D0
        0x08003c98L, // Saturn D1
        0x08003c9cL, // Saturn P
        0x08003cb0L, // Saturn carry
        0x00041440L  // 256-entry BUSCC selector handler table
    };

    private DecompInterface decompiler;

    @Override
    public void run() throws Exception {
        String[] arguments = getScriptArgs();
        String[] targets = arguments.length > 0
            ? arguments[0].split(",")
            : new String[] { Long.toString(DEFAULT_ADDRESS) };
        int depth = arguments.length > 1
            ? Integer.parseInt(arguments[1])
            : DEFAULT_DEPTH;
        boolean compact = arguments.length > 2 &&
            arguments[2].equalsIgnoreCase("compact");

        decompiler = new DecompInterface();
        decompiler.toggleCCode(true);
        decompiler.toggleSyntaxTree(true);
        decompiler.setSimplificationStyle("decompile");
        if (!decompiler.openProgram(currentProgram)) {
            printerr("无法打开反编译器：" + decompiler.getLastMessage());
            return;
        }

        try {
            for (String encodedTarget : targets) {
                long target = Long.decode(encodedTarget);
                Address targetAddress = toAddr(target);
                Function targetFunction =
                    currentProgram.getFunctionManager().getFunctionContaining(targetAddress);
                if (targetFunction == null) {
                    disassemble(targetAddress);
                    targetFunction = createFunction(targetAddress, null);
                }
                if (targetFunction == null) {
                    printerr("无法在目标地址建立函数：" + targetAddress);
                    continue;
                }

                println("=== 目标函数 ===");
                reportFunction(targetFunction, !compact);

                println("\n=== 调用者树 ===");
                reportCallers(targetFunction, depth, "", new LinkedHashSet<>());

                println("\n=== 被调函数 ===");
                for (Function called : targetFunction.getCalledFunctions(monitor)) {
                    println(formatFunction(called));
                }
            }

            if (!compact) {
                println("\n=== 关键常量引用 ===");
                reportInterestingConstants();
            }
        } finally {
            decompiler.dispose();
        }
    }

    private void reportFunction(Function function, boolean includeInstructions) {
        println(formatFunction(function));
        if (includeInstructions) {
            Listing listing = currentProgram.getListing();
            InstructionIterator instructions =
                listing.getInstructions(function.getBody(), true);
            while (instructions.hasNext() && !monitor.isCancelled()) {
                Instruction instruction = instructions.next();
                println(String.format(
                    "  %s  %s",
                    instruction.getAddress(),
                    instruction
                ));
            }
        }

        DecompileResults results = decompiler.decompileFunction(function, 60, monitor);
        println("\n--- 伪 C ---");
        if (results.decompileCompleted() && results.getDecompiledFunction() != null) {
            println(results.getDecompiledFunction().getC());
        } else {
            println("反编译失败：" + results.getErrorMessage());
        }
    }

    private void reportCallers(
        Function function,
        int remainingDepth,
        String indent,
        Set<Address> visited
    ) {
        println(indent + formatFunction(function));
        if (remainingDepth == 0 || !visited.add(function.getEntryPoint())) {
            return;
        }

        ReferenceIterator references =
            currentProgram.getReferenceManager().getReferencesTo(function.getEntryPoint());
        while (references.hasNext() && !monitor.isCancelled()) {
            Reference reference = references.next();
            if (!reference.getReferenceType().isCall()) {
                continue;
            }
            Function caller = currentProgram.getFunctionManager()
                .getFunctionContaining(reference.getFromAddress());
            if (caller != null) {
                reportCallers(caller, remainingDepth - 1, indent + "  ", visited);
            }
        }
    }

    private void reportInterestingConstants() {
        Set<String> matches = new LinkedHashSet<>();
        FunctionIterator functions =
            currentProgram.getFunctionManager().getFunctions(true);
        Listing listing = currentProgram.getListing();

        while (functions.hasNext() && !monitor.isCancelled()) {
            Function function = functions.next();
            InstructionIterator instructions =
                listing.getInstructions(function.getBody(), true);
            while (instructions.hasNext()) {
                Instruction instruction = instructions.next();
                for (int operandIndex = 0;
                     operandIndex < instruction.getNumOperands();
                     operandIndex++) {
                    for (Object object : instruction.getOpObjects(operandIndex)) {
                        if (!(object instanceof Scalar)) {
                            continue;
                        }
                        long value = ((Scalar) object).getUnsignedValue();
                        for (long interesting : INTERESTING_CONSTANTS) {
                            if (value == interesting) {
                                matches.add(String.format(
                                    "%s  %s  常量=0x%08x  函数=%s",
                                    instruction.getAddress(),
                                    instruction,
                                    value,
                                    formatFunction(function)
                                ));
                            }
                        }
                    }
                }
            }
        }

        for (String match : matches) {
            println(match);
        }
    }

    private String formatFunction(Function function) {
        return String.format(
            "%s @ %s",
            function.getName(),
            function.getEntryPoint()
        );
    }
}
