# syntax=docker/dockerfile:1.7
# One Dockerfile for every Java service:
#   docker build -f infra/docker/java-service.Dockerfile --build-arg SERVICE=payment-service -t payguard/payment-service:local .
# Build context = repository root (multi-module Maven reactor).

# ---------------------------------------------------------------------------------------------- build stage
FROM maven:3.10.0-eclipse-temurin-27 AS build
ARG SERVICE
WORKDIR /workspace

# 1) POMs only, so dependency downloads are cached until a POM changes.
COPY pom.xml ./
COPY libs/payguard-events/pom.xml libs/payguard-events/
COPY libs/payguard-platform/pom.xml libs/payguard-platform/
COPY services/account-service/pom.xml services/account-service/
COPY services/payment-service/pom.xml services/payment-service/
COPY services/case-service/pom.xml services/case-service/
COPY services/notification-service/pom.xml services/notification-service/
COPY services/api-gateway/pom.xml services/api-gateway/
COPY services/ai-copilot-service/pom.xml services/ai-copilot-service/
RUN --mount=type=cache,target=/root/.m2 \
    mvn -B -ntp -q -pl services/${SERVICE} -am dependency:go-offline -DskipTests || true

# 2) Sources, then package only the requested service and the libraries it needs.
COPY libs libs
COPY services services
RUN --mount=type=cache,target=/root/.m2 \
    mvn -B -ntp -pl services/${SERVICE} -am package -DskipTests \
 && cp services/${SERVICE}/target/${SERVICE}.jar /workspace/app.jar

# -------------------------------------------------------------------------------------------- runtime stage
FROM eclipse-temurin:25-jre AS runtime
ARG SERVICE
LABEL org.opencontainers.image.title="payguard-${SERVICE}" \
      org.opencontainers.image.source="https://github.com/your-github-user/payguard" \
      org.opencontainers.image.licenses="MIT"

RUN groupadd --system --gid 10001 app && useradd --system --uid 10001 --gid app --no-create-home app
WORKDIR /app
COPY --from=build --chown=10001:10001 /workspace/app.jar /app/app.jar

USER 10001
ENV JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=75 -XX:+ExitOnOutOfMemoryError -XX:+UseG1GC" \
    SPRING_MAIN_BANNER_MODE=off
ENTRYPOINT ["java", "-jar", "/app/app.jar"]
