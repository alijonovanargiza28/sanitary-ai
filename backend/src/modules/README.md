# Planned domain modules

Auth, Factory, Room, Camera, Worker, Shift, PPE, Detection, SafetyAlert, Notification.

Implement each as an isolated NestJS module after approval. Controllers handle
transport, application services handle use cases, and repositories isolate Prisma
persistence. Domain modules should import PrismaModule to obtain PrismaService.
Health, Prisma infrastructure and the stateless Detection proxy are registered. Phase 2 defines the database
schema and reference seed without persistence APIs or authentication. Phase 5 forwards image inference to FastAPI without database writes.
Prisma connects lazily; /health remains liveness, not database readiness.
Detection will integrate with the separate AI service; WebSocket delivery is deferred.
