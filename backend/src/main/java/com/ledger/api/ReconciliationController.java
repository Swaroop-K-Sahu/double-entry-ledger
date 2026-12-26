package com.ledger.api;

import com.ledger.api.dto.ReconciliationReport;
import com.ledger.service.ReconciliationService;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/reconciliation")
public class ReconciliationController {

    private final ReconciliationService reconciliationService;

    public ReconciliationController(ReconciliationService reconciliationService) {
        this.reconciliationService = reconciliationService;
    }

    @PostMapping("/run")
    public ReconciliationReport runNow() {
        return reconciliationService.runReconciliation();
    }

    @GetMapping("/latest")
    public ReconciliationReport latest() {
        return reconciliationService.getLatestOrRun();
    }
}