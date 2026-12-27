package com.ledger.api;

import com.ledger.exception.AccountNotFoundException;
import com.ledger.exception.CurrencyMismatchException;
import com.ledger.exception.IdempotencyConflictException;
import com.ledger.exception.IdempotencyInProgressException;
import com.ledger.exception.InsufficientFundsException;
import com.ledger.exception.InvalidTransferException;
import com.ledger.exception.JournalEntryNotFoundException;
import org.springframework.dao.PessimisticLockingFailureException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.MissingRequestHeaderException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.transaction.CannotCreateTransactionException;

import java.net.URI;
import java.util.stream.Collectors;

@RestControllerAdvice // Global exception filter for all @RestController classes
public class GlobalExceptionHandler {

    @ExceptionHandler({AccountNotFoundException.class, JournalEntryNotFoundException.class})
    ProblemDetail handleNotFound(RuntimeException ex) {
        return buildProblem(HttpStatus.NOT_FOUND, "Resource Not Found", "not-found", ex.getMessage());
    }

    @ExceptionHandler({InsufficientFundsException.class, CurrencyMismatchException.class})
    ProblemDetail handleBusinessRule(RuntimeException ex) {
        return buildProblem(HttpStatusCode.valueOf(422), "Business Rule Violation", "unprocessable", ex.getMessage());
    }

    @ExceptionHandler(InvalidTransferException.class)
    ProblemDetail handleInvalid(InvalidTransferException ex) {
        return buildProblem(HttpStatus.BAD_REQUEST, "Invalid Ledger Request", "invalid-request", ex.getMessage());
    }

    @ExceptionHandler(IdempotencyConflictException.class)
    ProblemDetail handleConflict(IdempotencyConflictException ex) {
        return buildProblem(HttpStatus.CONFLICT, "Idempotency Conflict", "idempotency-conflict", ex.getMessage());
    }

    @ExceptionHandler(IdempotencyInProgressException.class)
    ResponseEntity<ProblemDetail> handleInProgress(IdempotencyInProgressException ex) {
        ProblemDetail pd = buildProblem(
                HttpStatus.CONFLICT, "Request In Progress", "idempotency-in-progress", ex.getMessage());
        return ResponseEntity.status(HttpStatus.CONFLICT)
                .header(HttpHeaders.RETRY_AFTER, "1")
                .body(pd);
    }

    @ExceptionHandler(PessimisticLockingFailureException.class)
    ResponseEntity<ProblemDetail> handleLockTimeout(PessimisticLockingFailureException ex) {
        ProblemDetail pd = buildProblem(
                HttpStatus.SERVICE_UNAVAILABLE, "Account Lock Contention", "lock-timeout",
                "Account is temporarily busy under high contention; retry safely with the same Idempotency-Key");
        return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                .header(HttpHeaders.RETRY_AFTER, "1")
                .body(pd);
    }

    @ExceptionHandler(MissingRequestHeaderException.class)
    ProblemDetail handleMissingHeader(MissingRequestHeaderException ex) {
        return buildProblem(HttpStatus.BAD_REQUEST, "Missing Required Header", "missing-header",
                "Required header '" + ex.getHeaderName() + "' is missing");
    }

    @ExceptionHandler(MethodArgumentNotValidException.class)
    ProblemDetail handleValidation(MethodArgumentNotValidException ex) {
        String detail = ex.getBindingResult().getFieldErrors().stream()
                .map(fe -> fe.getField() + ": " + fe.getDefaultMessage())
                .collect(Collectors.joining("; "));
        return buildProblem(HttpStatus.BAD_REQUEST, "Validation Failed", "validation-error", detail);
    }

    private static ProblemDetail buildProblem(HttpStatusCode status, String title, String code, String detail) {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(status, detail);
        pd.setTitle(title);
        pd.setType(URI.create("https://ledger.local/errors/" + code));
        return pd;
    }

    @ExceptionHandler(CannotCreateTransactionException.class)
    ResponseEntity<ProblemDetail> handleDbPoolBusy(CannotCreateTransactionException ex) {
        ProblemDetail pd = buildProblem(
                HttpStatus.SERVICE_UNAVAILABLE,
                "Database Pool Saturated",
                "db-pool-busy",
                "Service is temporarily busy under high contention; retry safely with the same Idempotency-Key"
        );
        return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                .header(HttpHeaders.RETRY_AFTER, "1")
                .body(pd);
    }
}