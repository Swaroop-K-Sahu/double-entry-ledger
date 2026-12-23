package com.ledger.api;

import com.ledger.service.LedgerEventHub;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

@RestController
@RequestMapping("/api/v1")
public class EventStreamController {

    private final LedgerEventHub eventHub;

    public EventStreamController(LedgerEventHub eventHub) {
        this.eventHub = eventHub;
    }

    @GetMapping(value = "/stream/events", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter streamEvents() {
        return eventHub.subscribe();
    }
}