FROM docker.io/library/maven:3.9.12-eclipse-temurin-25@sha256:4f82a03a7d6679281952d628131299b1be88d7030a49c6a2b7d2ba2642e44e3e AS build
WORKDIR /work
COPY backend/pom.xml backend/pom.xml
COPY backend/src/main/java/dev/yeomoa/ backend/src/main/java/dev/yeomoa/
COPY backend/src/main/resources/application.properties backend/src/main/resources/application.properties
COPY backend/src/main/resources/db/migration/V1__initial.sql backend/src/main/resources/db/migration/V1__initial.sql
COPY backend/src/main/resources/db/migration/V2__places.sql backend/src/main/resources/db/migration/V2__places.sql
COPY backend/src/main/resources/db/migration/V3__itinerary.sql backend/src/main/resources/db/migration/V3__itinerary.sql
COPY backend/src/main/resources/db/migration/V4__google_places.sql backend/src/main/resources/db/migration/V4__google_places.sql
COPY backend/src/main/resources/db/migration/V5__invitation_management.sql backend/src/main/resources/db/migration/V5__invitation_management.sql
COPY backend/src/main/resources/db/migration/V6__member_roles.sql backend/src/main/resources/db/migration/V6__member_roles.sql
COPY backend/src/main/resources/db/migration/V7__trip_history.sql backend/src/main/resources/db/migration/V7__trip_history.sql
COPY backend/src/main/resources/db/migration/V8__atlas.sql backend/src/main/resources/db/migration/V8__atlas.sql
COPY backend/src/main/resources/atlas-regions.txt backend/src/main/resources/atlas-regions.txt
COPY backend/src/main/resources/db/migration/V9__expenses.sql backend/src/main/resources/db/migration/V9__expenses.sql
COPY backend/src/main/resources/db/migration/V10__account_trips.sql backend/src/main/resources/db/migration/V10__account_trips.sql
COPY backend/src/main/resources/db/migration/V11__member_exit.sql backend/src/main/resources/db/migration/V11__member_exit.sql
COPY backend/src/main/resources/db/migration/V12__change_alerts.sql backend/src/main/resources/db/migration/V12__change_alerts.sql
COPY backend/src/main/resources/db/migration/V13__cancellation_deadlines.sql backend/src/main/resources/db/migration/V13__cancellation_deadlines.sql
COPY backend/src/main/resources/db/migration/V14__place_votes.sql backend/src/main/resources/db/migration/V14__place_votes.sql
COPY backend/src/main/resources/db/migration/V15__expense_splits_and_budgets.sql backend/src/main/resources/db/migration/V15__expense_splits_and_budgets.sql
COPY backend/src/main/resources/db/migration/V16__personal_task_templates.sql backend/src/main/resources/db/migration/V16__personal_task_templates.sql
COPY public/export.html public/export.css public/export.js public/
COPY public/expenses.html public/expenses.css public/expense-split.js public/expense-view.js public/expenses.js public/expense-export.js public/
COPY public/atlas.html public/atlas.css public/atlas-regions.js public/atlas-map.js public/atlas.js public/atlas-geo.js public/
COPY public/index.html public/app.css public/collaboration.css public/planning.css public/travel.css public/session.js public/auth.js public/navigation.js public/account.js public/trip-list.js public/trip-screens.js public/app-shell.js public/place-view.js public/trip-view.js public/trip-forms.js public/conflicts.js public/permissions.js public/app.js public/presentation.js public/reminders.js public/preparation.js public/pending.js public/itinerary.js public/places.js public/home.js public/travel.js public/dialogs.js public/history.js public/invitations.js public/members.js public/attachments.js public/reservations.js public/maps.js public/offline.html public/offline.js public/sw.js public/tokyo.webp public/sky.webp public/places.webp public/
COPY assets/brand/yeomoa-icon.png assets/brand/yeomoa-icon.png
RUN --mount=type=cache,target=/root/.m2 cd backend && mvn -B -ntp -Dmaven.test.skip=true package

FROM docker.io/library/eclipse-temurin:25.0.2_10-jre-noble@sha256:a051234f864d7ab78bf0188c3c540ac06c711a3b566f00f246be37073cc99dce
RUN groupadd --gid 10001 yeomoa && useradd --uid 10001 --gid 10001 --no-create-home yeomoa && mkdir /data && chown 10001:10001 /data && chmod 700 /data
WORKDIR /app
COPY --from=build /work/backend/target/yeomoa-0.1.0.jar /app/yeomoa.jar
USER 10001:10001
ENTRYPOINT ["java","-Xmx2g","-XX:MaxDirectMemorySize=256m","-Xlog:gc:file=/tmp/yeomoa-gc.log:time,level,tags:filecount=2,filesize=4m","-jar","/app/yeomoa.jar"]
