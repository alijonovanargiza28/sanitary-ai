import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  // Prisma 6 connects lazily on the first query. Keep /health a liveness check
  // while no dedicated database is configured; never connect during bootstrap.
  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
