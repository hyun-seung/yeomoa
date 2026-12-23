package dev.yeomoa;

import java.lang.annotation.*;
import org.springframework.boot.test.context.SpringBootTest;

// All API suites share one Spring context and its exclusive storage owner.
@Target(ElementType.TYPE)
@Retention(RetentionPolicy.RUNTIME)
@SpringBootTest(classes = {YeomoaApplication.class, CommitFaultConfiguration.class},
    webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
    properties = "yeomoa.storage.min-free-bytes=0")
@interface YeomoaIntegration {}
