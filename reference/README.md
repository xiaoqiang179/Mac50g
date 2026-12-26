# HP 50g and Saturn references

Git tracks the Saturn programming references in `reference/satrun/` for CPU, BUSCC, MMU,
I/O, and peripheral work. They ship in the source archive only. The official HP 50g PDFs
in the root of `reference/` belong to Hewlett-Packard and restrict copying without written
permission. Keep them local. Git and release builds exclude them.

## Local HP 50g manuals

| Local file | Document | Edition and length | SHA-256 |
| --- | --- | --- | --- |
| `hp50g-users-manual-en.pdf` | HP 50g User's Manual | English, 1st edition, 184 pages | `fbab42f5c2235ecf159734dfc0a7c17c03b9142b5dc10c43852c9af96d35ff08` |
| `hp50g-users-guide-en.pdf` | HP 50g User's Guide | English, 1st edition, 887 pages | `890af4bcce8974bab3867c7783c77e9b63f08f3d2e53e13bc7adeddda8b04122` |
| `hp50g-advanced-users-reference-en.pdf` | HP 50g/49g+/48gII Advanced User's Reference Manual | English, 2nd edition, 693 pages | `d7f15f3c06ba674f4ecf3a4b35dccdab7c098a3a7b46e1892f86f9751616e333` |

The hpcalc archive of Hewlett-Packard publications hosts these editions.

- [HP 50g User's Manual](https://literature.hpcalc.org/official/hp50g-um-en.pdf)
- [HP 50g User's Guide](https://literature.hpcalc.org/official/hp50g-ug-en.pdf)
- [HP 50g/49g+/48gII Advanced User's Reference Manual](https://literature.hpcalc.org/official/hp50g-aur-en.pdf)

Check fresh copies with `pdfinfo` for page counts and `shasum -a 256 reference/*.pdf`
for file identity.

## Local HP 50g CD tutorials

The `LearningModules/` folder comes from the disc labeled `50GCDUSERGUIDE`.
The original `LearningModules/50g.zip` contains 56 PDF tutorials and has SHA-256
`bf16a35129e27c9d862ce95bf5aa2a1850adbfd4ef0ee517faf8e0b65b51b64d`.
Git ignores the entire directory. Use the tutorials locally like the manuals.

## Tracked Saturn references

| File | Title and authors | Edition and length | SHA-256 | Distribution notes |
| --- | --- | --- | --- | --- |
| `satrun/asmtut.pdf` | Gilbert Fernandes and Eric Rechlin, *Introduction to Saturn Assembly Language* | 3rd edition, 2005-07-16, 189 pages | `c91efae69b0e8e0ac088ae7582e913c025306a1c308391443c6a53ff0176d4e0` | The text permits copying and distribution with authorship intact. |
| `satrun/newopcodes.txt` | Eric Rechlin, *New Saturn Instructions* | 1.00, 2005-05-22, 13,585 bytes | `4fb65a326db5bb0e10c2cefe53c64d974ceee8f205d763a9d94d99a013701aa9` | Preserve the author, version, contact details, and original CRLF bytes. The original hpcalc archive provides this file. |
| `satrun/saturn.pdf` | Matthew Mastracci, *Guide to the Saturn Processor (With HP48 Applications)* | Rev. 1.0b, 36 pages | `cd2c66a926fd33cd7fe60f01d7290fa89ad44098f9bdfbcb4c933c2094bdfdb8` | The text permits free copying and distribution without additions or deletions. The cover retains a request to contact the author before publication. |

### Sources

- [Introduction to Saturn Assembly Language](https://www.hpcalc.org/details/1693)
- [New Saturn Opcodes](https://www.hpcalc.org/details/6259)
- Matthew Mastracci originally distributed *Guide to the Saturn Processor* as
  `saturn.doc`. The PDF preserves the author, copyright, distribution conditions, and
  contact details from the text.

Use these documents for factual reference. For every direct port or behavioral rewrite,
record file-level provenance in the source, tests, [source matrix](../docs/release/THIRD_PARTY_SOURCE_MATRIX.md),
and [development log](../docs/DEVELOPMENT_LOG.md).
