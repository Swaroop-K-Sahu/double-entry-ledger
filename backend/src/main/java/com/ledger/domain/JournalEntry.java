package com.ledger.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import org.hibernate.annotations.DynamicUpdate;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "journal_entries")
@DynamicUpdate // UPDATE only changes 'status', matching our Postgres immutability trigger
public class JournalEntry {

    @Id
    private UUID id;

    @Column(name = "idempotency_key", nullable = false, unique = true, updatable = false, length = 128)
    private String idempotencyKey;

    @JdbcTypeCode(SqlTypes.CHAR)
    @Column(name = "request_hash", nullable = false, updatable = false, length = 64, columnDefinition = "char(64)")
    private String requestHash;

    @JdbcTypeCode(SqlTypes.CHAR)
    @Column(name = "currency", nullable = false, updatable = false, length = 3, columnDefinition = "char(3)")
    private String currency;

    @Column(name = "reference_note", updatable = false, length = 255)
    private String referenceNote;

    @Enumerated(EnumType.STRING)
    @Column(name = "status", nullable = false, length = 16)
    private JournalStatus status;

    @Column(name = "reversal_of_id", updatable = false)
    private UUID reversalOfId;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "response_snapshot", nullable = false, updatable = false, columnDefinition = "jsonb")
    private String responseSnapshot;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    protected JournalEntry() {}

    public JournalEntry(UUID id, String idempotencyKey, String requestHash, String currency,
                        String referenceNote, JournalStatus status, UUID reversalOfId,
                        String responseSnapshot, Instant createdAt) {
        this.id = id;
        this.idempotencyKey = idempotencyKey;
        this.requestHash = requestHash;
        this.currency = currency;
        this.referenceNote = referenceNote;
        this.status = status;
        this.reversalOfId = reversalOfId;
        this.responseSnapshot = responseSnapshot;
        this.createdAt = createdAt;
    }

    public UUID getId() { return id; }
    public String getIdempotencyKey() { return idempotencyKey; }
    public String getRequestHash() { return requestHash; }
    public String getCurrency() { return currency; }
    public String getReferenceNote() { return referenceNote; }
    public JournalStatus getStatus() { return status; }
    public UUID getReversalOfId() { return reversalOfId; }
    public String getResponseSnapshot() { return responseSnapshot; }
    public Instant getCreatedAt() { return createdAt; }

    public void setStatus(JournalStatus status) { this.status = status; }
}