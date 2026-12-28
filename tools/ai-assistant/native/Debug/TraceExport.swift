import Foundation

// Export uses its own allowlist. Exclude unknown events, future fields, and provider-supplied free text.
enum TraceExport {
    private static let vocabulary: Set<String> = Set("""
    run_start run_end session_context agent_setup agent_decision model_request model_response model_error
    model_context model_outbound manual_context tool_start tool_result sequence_stage device_step mcp_call
    confirmation_result log_serialize_error sequence legacy calculator no-device unavailable recap resume clear clarify
    search_hp50g_manual search_manual read_history execute_sequence read_calculator finish_task pause_request ask_user
    schema compile draft approval review permissions evidence_budget preflight recheck recheck_read task_context
    connect list_tools baseline baseline_lock baseline_read baseline_unlock passive_read write_lock write_unlock
    wake_lock wake_recheck wake_send wake_read wake_unlock shutdown unverified_shutdown
    wake_changed wake_unknown wake_mismatch wake_unlock_failed wake_forbidden wake_unavailable
    send receipt verify progress reference_check sequence_rejected context_compression retry_draft retry_claim supplement finish
    get_status press_keys lock_input unlock_input cancel read_stack_snapshot read_display_text get_lcd read_printer
    answered readback verified completed ok cached pending paused declined cancelled timeout failed started retry rejected interrupted
    unknown error mismatch unverified aborted partial insufficient awaiting_confirmation approved blocked incomplete
    invalid_input unsupported_object unsupported_command unsupported_state invalid_arguments invalid_budget
    unsupported_split invalid_baseline invalid_stack invalid_snapshot invalid_depth input_changed invalid_receipt
    step_budget key_budget depth_limit nibble_limit budget stalled model_truncated model_error invalid_call_id
    review_limit review_declined stale_authority stale_snapshot unsafe_keys no_authority owner_unverified
    lock_failed lock_lost unlock_unknown release_unknown baseline_unavailable reference_changed
    missing_receipt missing_display missing_evidence receipt_lost partial_press press_cancelled mcp_call_failed
    device_busy device_unavailable device_changed screen_target_changed unknown_state unstable_snapshot
    not_main_stack incomplete_stack incomplete_observation read_failed paper_mismatch entry_mismatch stack_mismatch
    missing_finish_task missing_tools expected_one_call empty_goal packed_actions replay_mismatch unverified_claim
    retry_before_input repeated_scene task_changed no_pending_task replayed_sequence replayed_effect
    """.split(whereSeparator: \.isWhitespace).map(String.init))

    private static func tag(_ name: String?) -> String? {
        guard let name, !name.isEmpty else { return nil }
        return vocabulary.contains(name) ? name : "other"
    }

    private static func event(_ event: TraceEvent) -> [String: Any] {
        let row = event.record
        var result: [String: Any] = ["index": event.id + 1]
        // Sandbox receipts contain private programs, calculator state and identifiers. Export only closed categories.
        if event.type == "sandbox_step" {
            result["type"] = "sandbox_step"
            result["stage"] = event.sandboxStage ?? "other"
            switch row["status"].text {
            case "ok", "rejected", "error", "interrupted", "verified", "partial": result["status"] = row["status"].text
            default: result["status"] = "other"
            }
            return result
        }
        result["type"] = tag(event.type)
        result["parent"] = event.parent.map { $0 + 1 }
        result["stage"] = tag(row["stage"].text ?? row["name"].text)
        result["status"] = tag(event.status)
        result["durationMs"] = event.duration
        result["elapsedMs"] = row["elapsedMs"].int
        result["iteration"] = row["iteration"].int
        result["step"] = event.error["step"].int ?? row["step"].int
        // Accept only known approval source values on this event. Keep the export allowlist for other fields unchanged.
        result["reason"] = event.confirmationSource?.rawValue ?? tag(row["reason"].text)
        result["error"] = tag(event.error["code"].text)
        result["executed"] = event.result["executed"].int
        if event.label != "read_history" { result["total"] = event.result["total"].int }
        // Keep missing, confirmed unsent, and possibly sent distinct. A Boolean false cannot encode all three.
        if let sent = event.error.fields["inputSent"] ?? row.fields["inputSent"] {
            if let value = sent.flag { result["inputSent"] = value }
            else { result["inputSent"] = NSNull() }
        }
        if event.modelCall {
            let metrics = event.reply["modelMetrics"]
            result["truncated"] = metrics["truncated"].flag
            result["recovery"] = metrics["recovery"].flag
            result["transportRetries"] = metrics["transportRetries"].int
            for key in ["inputTokens", "outputTokens", "reasoningTokens", "cachedInputTokens"] {
                result[key] = metrics["usage"][key].int ?? event.reply["response"]["usage"][key].int
            }
        }
        return result
    }

    static func data(for run: TraceRun) throws -> Data {
        var result: [String: Any] = [
            "format": "mac50g.diagnostics.v1", "calls": run.countedCalls.count, "damagedRows": run.damaged,
            "partialLine": run.partial, "events": run.events.map(event)
        ]
        result["executor"] = tag(run.start["executor"].text)
        result["route"] = tag(run.end["route"].text)
        result["durationMs"] = run.end["durationMs"].int
        result["firstFailure"] = run.firstFailure.map { $0 + 1 }
        result["status"] = tag(run.status)
        // Export only locally parsed completion values. Keep the question, checks, receipts, and answer on this machine.
        result["completion"] = run.completion?.rawValue
        result["answerDelivered"] = run.answerDelivered
        result["keys"] = run.keyCount
        result["inputTokens"] = run.usage("inputTokens")
        result["outputTokens"] = run.usage("outputTokens")
        return try JSONSerialization.data(withJSONObject: result, options: [.prettyPrinted, .sortedKeys])
    }
}
