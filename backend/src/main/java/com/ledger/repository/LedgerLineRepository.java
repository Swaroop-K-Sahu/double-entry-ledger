
package com.ledger.repository;

import com.ledger.domain.LedgerLine;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.UUID;

public interface LedgerLineRepository extends JpaRepository<LedgerLine, UUID> {
    List<LedgerLine> findByJournalEntryIdOrderByCreatedAtAsc(UUID journalEntryId);
    Page<LedgerLine> findByAccountIdOrderByCreatedAtDesc(UUID accountId, Pageable pageable);
}

