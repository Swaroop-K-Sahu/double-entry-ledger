package com.ledger.config;

import org.apache.kafka.clients.admin.NewTopic;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.kafka.config.TopicBuilder;

@Configuration
public class KafkaTopicConfig {

    public static final String TRANSFERS_TOPIC = "ledger.transfers.completed";
    public static final String TRANSFERS_DLQ_TOPIC = "ledger.transfers.dlq";

    @Bean
    NewTopic transfersCompletedTopic() {
        return TopicBuilder.name(TRANSFERS_TOPIC)
                .partitions(3)
                .replicas(1)
                .build();
    }

    @Bean
    NewTopic transfersDlqTopic() {
        return TopicBuilder.name(TRANSFERS_DLQ_TOPIC)
                .partitions(1)
                .replicas(1)
                .build();
    }
}