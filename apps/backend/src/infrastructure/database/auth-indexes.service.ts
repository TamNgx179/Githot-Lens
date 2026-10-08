import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { authModels } from '../../features/auth/auth-persistence.module.js';
@Injectable()
export class AuthIndexesService implements OnModuleInit {
  constructor(@InjectConnection() private readonly connection: Connection) {}
  async onModuleInit() {
    const hello = await this.connection.db!.admin().command({ hello: 1 });
    if (!hello.setName && hello.msg !== 'isdbgrid') throw new Error('Auth cần MongoDB replica set hoặc mongos cho transaction.');
    // createIndexes không drop index/data; duplicate hiện hữu làm startup fail để sửa có kiểm soát.
    for (const entry of authModels) await this.connection.model(entry.name).createIndexes();
  }
}
