# Stage 1: Build executable Spring Boot JAR
FROM eclipse-temurin:25-jdk-alpine AS build
WORKDIR /app

# Cache Maven dependencies before copying source code
COPY .mvn .mvn
COPY mvnw pom.xml ./
RUN chmod +x mvnw && ./mvnw dependency:go-offline -B

COPY src src
RUN ./mvnw clean package -DskipTests -B

# Stage 2: Minimal non-root JDK 25 runtime
FROM eclipse-temurin:25-jre-alpine
RUN addgroup -S spring && adduser -S spring -G spring
USER spring:spring
WORKDIR /app

COPY --from=build /app/target/double-entry-ledger-0.1.0-SNAPSHOT.jar app.jar

# Tune memory via env vars: 60.0 on 512 MB Render Free, up to 75.0 on larger VMs
ENV PORT=8080 \
    JAVA_OPTS="-XX:+UseCompactObjectHeaders -XX:MaxRAMPercentage=65.0 -XX:+ExitOnOutOfMemoryError"

EXPOSE 8080

# BusyBox wget is built into Alpine (no extra apk packages needed)
HEALTHCHECK --interval=30s --timeout=5s --start-period=45s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider "http://127.0.0.1:${PORT}/actuator/health" || exit 1

ENTRYPOINT ["sh", "-c", "exec java $JAVA_OPTS -jar app.jar"]