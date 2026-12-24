package com.ledger.api;

import com.ledger.api.dto.AccountSummaryResponse;
import com.ledger.api.dto.OutboxEventResponse;
import com.ledger.api.dto.PagedLedgerResponse;
import com.ledger.api.dto.ReversalRequest;
import com.ledger.api.dto.ReversalResponse;
import com.ledger.api.dto.TransferRequest;
import com.ledger.api.dto.TransferResponse;
import com.ledger.service.AccountQueryService;
import com.ledger.service.ReversalService;
import com.ledger.service.TransferService;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import com.ledger.api.dto.JournalEntryDetailResponse;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1")
public class LedgerController {

    private final TransferService transferService;
    private final ReversalService reversalService;
    private final AccountQueryService queryService;

    public LedgerController(TransferService transferService,
                            ReversalService reversalService,
                            AccountQueryService queryService) {
        this.transferService = transferService;
        this.reversalService = reversalService;
        this.queryService = queryService;
    }

    @GetMapping("/accounts")
    public List<AccountSummaryResponse> listAccounts() {
        return queryService.listAccountsWithDerivedBalances();
    }

    @GetMapping("/accounts/{accountId}/ledger")
    public PagedLedgerResponse getLedger(
            @PathVariable UUID accountId,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size
    ) {
        return queryService.getAccountLedger(accountId, page, size);
    }

    @PostMapping("/transfers")
    public ResponseEntity<TransferResponse> transfer(
            @RequestHeader("Idempotency-Key") String idempotencyKey,
            @Valid @RequestBody TransferRequest request
    ) {
        TransferResponse response = transferService.executeTransfer(idempotencyKey, request);
        HttpStatus status = response.replayed() ? HttpStatus.OK : HttpStatus.CREATED;
        return ResponseEntity.status(status)
                .header("X-Idempotent-Replay", String.valueOf(response.replayed()))
                .body(response);
    }

    @PostMapping("/transfers/{entryId}/reverse")
    public ResponseEntity<ReversalResponse> reverse(
            @PathVariable UUID entryId,
            @RequestHeader("Idempotency-Key") String idempotencyKey,
            @Valid @RequestBody(required = false) ReversalRequest request
    ) {
        String reason = request == null ? null : request.reason();
        ReversalResponse response = reversalService.reverseEntry(entryId, idempotencyKey, reason);
        HttpStatus status = response.replayed() ? HttpStatus.OK : HttpStatus.CREATED;
        return ResponseEntity.status(status)
                .header("X-Idempotent-Replay", String.valueOf(response.replayed()))
                .body(response);
    }

    @GetMapping("/outbox")
    public List<OutboxEventResponse> listOutboxEvents() {
        return queryService.getRecentOutboxEvents();
    }

    @GetMapping("/journal")
    public List<JournalEntryDetailResponse> listJournalEntries(
            @RequestParam(defaultValue = "25") int limit
    ) {
        return queryService.getRecentJournalEntries(limit);
    }
}