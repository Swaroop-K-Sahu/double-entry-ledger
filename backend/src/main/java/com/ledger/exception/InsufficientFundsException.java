package com.ledger.exception;
import java.math.BigDecimal;
import java.util.UUID;
public class InsufficientFundsException extends RuntimeException {
    public InsufficientFundsException(UUID accountId, BigDecimal available, BigDecimal requested) {
        super("Insufficient funds in account " + accountId + ": available=" + available + ", requested=" + requested);
    }
}

