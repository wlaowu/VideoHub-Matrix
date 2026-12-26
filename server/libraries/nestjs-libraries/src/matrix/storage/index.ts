import { Module } from '@nestjs/common';
import {
  PrismaRepository,
  PrismaService,
  PrismaTransaction,
} from '../../database/prisma/prisma.service';

const database = [PrismaService, PrismaRepository, PrismaTransaction];

@Module({ providers: database, exports: database })
export class MatrixStorageModule {}
