import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  CameraConnectivityStatus,
  CameraSlot,
  FactoryScope,
  PPECode,
  Prisma,
  PrismaClient,
  RoomCode,
  ShiftSlot,
} from '@prisma/client';

export const ROOM_NAMES: Record<RoomCode, string> = {
  RAW_MATERIAL_PREPARATION: 'Raw Material Preparation',
  WASHING_CUTTING: 'Washing & Cutting',
  SEASONING_MIXING: 'Seasoning & Mixing',
  PACKAGING: 'Packaging',
  COLD_STORAGE: 'Cold Storage',
  QUALITY_CONTROL: 'Quality Control',
};
const PPE_NAMES: Record<PPECode, string> = {
  HAIRNET: 'Hairnet',
  MASK: 'Mask',
  GLOVES: 'Gloves',
  PROTECTIVE_COAT: 'Protective coat',
  SAFETY_FOOTWEAR: 'Safety footwear',
};

type ShiftConfig = { name: string; start: string; end: string };
export type SeedConfig = {
  factoryName: string;
  timezone: string;
  violationConfirmationMs: number;
  shifts: Record<ShiftSlot, ShiftConfig>;
  requiredPpeByRoom: Record<RoomCode, PPECode[]>;
};

export const DEFAULT_CONFIG: SeedConfig = {
  factoryName: 'SafeVision Kimchi Factory',
  timezone: 'Asia/Seoul',
  violationConfirmationMs: 3000,
  shifts: {
    FIRST: { name: 'Day shift', start: '08:00', end: '16:00' },
    SECOND: { name: 'Evening shift', start: '16:00', end: '00:00' },
  },
  requiredPpeByRoom: Object.fromEntries(
    Object.values(RoomCode).map((room) => [room, Object.values(PPECode)]),
  ) as SeedConfig['requiredPpeByRoom'],
};

function object(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} must be an object`);
  }
  return value as Record<string, unknown>;
}

function keys(value: Record<string, unknown>, expected: string[], label: string) {
  if (Object.keys(value).length !== expected.length || expected.some((key) => !(key in value))) {
    throw new Error(`${label} must contain exactly: ${expected.join(', ')}`);
  }
}

function text(value: unknown, label: string, maximum: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum) {
    throw new Error(`${label} must be nonempty text of at most ${maximum} characters`);
  }
  return value.trim();
}

export function minutes(value: unknown): number {
  if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) {
    throw new Error('Shift time must use HH:mm (00:00 to 23:59)');
  }
  const [hours, minute] = value.split(':').map(Number);
  return hours * 60 + minute;
}

export function validateConfig(input: unknown): SeedConfig {
  const config = object(input, 'Seed configuration');
  keys(config, ['factoryName', 'timezone', 'violationConfirmationMs', 'shifts', 'requiredPpeByRoom'], 'Seed configuration');
  const factoryName = text(config.factoryName, 'factoryName', 160);
  const timezone = text(config.timezone, 'timezone', 64);
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone }).format();
  } catch {
    throw new Error('timezone must be a valid IANA timezone');
  }
  const window = config.violationConfirmationMs;
  if (typeof window !== 'number' || !Number.isSafeInteger(window) || window < 1 || window > 2147483647) {
    throw new Error('violationConfirmationMs must be a positive PostgreSQL integer');
  }
  const shifts = object(config.shifts, 'shifts');
  keys(shifts, Object.values(ShiftSlot), 'shifts');
  const parsedShifts = {} as Record<ShiftSlot, ShiftConfig>;
  for (const slot of Object.values(ShiftSlot)) {
    const shift = object(shifts[slot], `shifts.${slot}`);
    keys(shift, ['name', 'start', 'end'], `shifts.${slot}`);
    if (minutes(shift.start) === minutes(shift.end)) {
      throw new Error('A shift must have different start and end times');
    }
    parsedShifts[slot] = {
      name: text(shift.name, 'shift name', 100),
      start: shift.start as string,
      end: shift.end as string,
    };
  }
  const requirements = object(config.requiredPpeByRoom, 'requiredPpeByRoom');
  keys(requirements, Object.values(RoomCode), 'requiredPpeByRoom');
  const parsedRequirements = {} as SeedConfig['requiredPpeByRoom'];
  for (const room of Object.values(RoomCode)) {
    const codes = requirements[room];
    if (!Array.isArray(codes) || codes.some((code: unknown) => !Object.values(PPECode).includes(code as PPECode)) || new Set(codes).size !== codes.length) {
      throw new Error(`${room} must contain a list of unique PPE codes`);
    }
    parsedRequirements[room] = codes as PPECode[];
  }
  return { factoryName, timezone, violationConfirmationMs: window, shifts: parsedShifts, requiredPpeByRoom: parsedRequirements };
}

export function assertDedicatedDatabase(env: NodeJS.ProcessEnv): void {
  if (env.SAFEVISION_DATABASE_CONFIRMED !== 'true') {
    throw new Error('Set SAFEVISION_DATABASE_CONFIRMED=true only after verifying this database belongs exclusively to SafeVision');
  }
  let url: URL;
  try {
    url = new URL(env.DATABASE_URL ?? '');
  } catch {
    throw new Error('A dedicated PostgreSQL DATABASE_URL is required');
  }
  if (!['postgresql:', 'postgres:'].includes(url.protocol) || !/^\/safevision(?:_[a-z0-9_]+)?$/.test(url.pathname)) {
    throw new Error('Seed requires a dedicated database named safevision or safevision_<suffix>');
  }
}

export async function seed(prisma: PrismaClient, config: SeedConfig): Promise<void> {
  // Empty upsert updates deliberately preserve all operator configuration and
  // existing connectivity. Defaults are only applied to newly created records.
  await prisma.$transaction(async (tx) => {
    const factory = await tx.factory.upsert({
      where: { scope: FactoryScope.SINGLE_FACTORY },
      update: {},
      create: { name: config.factoryName, timezone: config.timezone },
    });
    const ppeTypes = new Map<PPECode, string>();
    for (const code of Object.values(PPECode)) {
      const ppe = await tx.pPEType.upsert({
        where: { code }, update: {}, create: { code, name: PPE_NAMES[code] },
      });
      ppeTypes.set(code, ppe.id);
    }
    for (const code of Object.values(RoomCode)) {
      const room = await tx.room.upsert({
        where: { factoryId_code: { factoryId: factory.id, code } },
        update: {}, create: { factoryId: factory.id, code, name: ROOM_NAMES[code] },
      });
      for (const slot of Object.values(CameraSlot)) {
        await tx.camera.upsert({
          where: { roomId_slot: { roomId: room.id, slot } },
          update: {},
          create: {
            roomId: room.id, slot, name: `${ROOM_NAMES[code]} / Camera ${Object.values(CameraSlot).indexOf(slot) + 1}`,
            connectivityStatus: CameraConnectivityStatus.DISCONNECTED,
          },
        });
      }
      for (const ppeCode of Object.values(PPECode)) {
        const ppeTypeId = ppeTypes.get(ppeCode)!;
        await tx.roomPPERequirement.upsert({
          where: { roomId_ppeTypeId: { roomId: room.id, ppeTypeId } },
          update: {},
          create: {
            roomId: room.id, ppeTypeId,
            isRequired: config.requiredPpeByRoom[code].includes(ppeCode),
            violationConfirmationMs: config.violationConfirmationMs,
          },
        });
      }
    }
    for (const slot of Object.values(ShiftSlot)) {
      const shift = config.shifts[slot];
      await tx.shift.upsert({
        where: { factoryId_slot: { factoryId: factory.id, slot } }, update: {},
        create: {
          factoryId: factory.id, slot, name: shift.name,
          startMinute: minutes(shift.start), endMinute: minutes(shift.end),
        },
      });
    }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30000 });
}

async function main(): Promise<void> {
  assertDedicatedDatabase(process.env);
  const config: unknown = process.env.SAFEVISION_SEED_CONFIG
    ? JSON.parse(readFileSync(resolve(process.env.SAFEVISION_SEED_CONFIG), 'utf8'))
    : DEFAULT_CONFIG;
  const validated = validateConfig(config);
  const prisma = new PrismaClient();
  try {
    await seed(prisma, validated);
    console.log('SafeVision reference seed complete; existing settings preserved. No accounts, workers, detections, alerts, evidence, or notifications created.');
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch(() => {
    // Avoid logging Prisma errors or connection strings that may contain secrets.
    console.error('SafeVision seed failed. Verify dedicated database confirmation, configuration, migration state and connectivity. No partial seed transaction is retained.');
    process.exitCode = 1;
  });
}
