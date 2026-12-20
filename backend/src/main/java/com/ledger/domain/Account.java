package com.ledger.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "accounts")
public class Account {

    @Id
    private UUID id;

    @Column(name = "account_code", nullable = false, unique = true, length = 32)
    private String accountCode;

    @Column(name = "owner_name", nullable = false, length = 120)
    private String ownerName;

    @Enumerated(EnumType.STRING) // Always STRING so DB stores 'LIABILITY', not integer 1
    @Column(name = "account_type", nullable = false, length = 16)
    private AccountType accountType;

    @JdbcTypeCode(SqlTypes.CHAR) // Matches PostgreSQL CHAR(3) / bpchar under ddl-auto=validate
    @Column(name = "currency", nullable = false, length = 3, columnDefinition = "char(3)")
    private String currency;

    @Column(name = "balance_snapshot", nullable = false, precision = 19, scale = 4)
    private BigDecimal balanceSnapshot;

    @Column(name = "allow_negative", nullable = false)
    private boolean allowNegative;

    @Version // Extra optimistic lock safety belt alongside SELECT ... FOR UPDATE
    @Column(name = "version", nullable = false)
    private long version;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    protected Account() {} // Hibernate needs a no-arg constructor to instantiate rows via reflection

    public Account(UUID id, String accountCode, String ownerName, AccountType accountType,
                   String currency, BigDecimal balanceSnapshot, boolean allowNegative, Instant createdAt) {
        this.id = id;
        this.accountCode = accountCode;
        this.ownerName = ownerName;
        this.accountType = accountType;
        this.currency = currency;
        this.balanceSnapshot = balanceSnapshot;
        this.allowNegative = allowNegative;
        this.createdAt = createdAt;
    }

    public UUID getId() { return id; }
    public String getAccountCode() { return accountCode; }
    public String getOwnerName() { return ownerName; }
    public AccountType getAccountType() { return accountType; }
    public String getCurrency() { return currency; }
    public BigDecimal getBalanceSnapshot() { return balanceSnapshot; }
    public boolean isAllowNegative() { return allowNegative; }
    public long getVersion() { return version; }
    public Instant getCreatedAt() { return createdAt; }

    public void setBalanceSnapshot(BigDecimal balanceSnapshot) {
        this.balanceSnapshot = balanceSnapshot;
    }
}