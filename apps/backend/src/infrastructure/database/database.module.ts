import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Configuration } from '../config/configuration.module.js';
@Module({ imports: [MongooseModule.forRootAsync({ inject: [Configuration], useFactory: (config: Configuration) => {
  config.validate();
  return { uri: config.mongoUri, serverSelectionTimeoutMS: 5000, autoIndex: false,
    maxPoolSize: 20, minPoolSize: 0, maxConnecting: 2, waitQueueTimeoutMS: 5000,
    maxIdleTimeMS: 60000, socketTimeoutMS: 30000, bufferCommands: false };
} })] })
export class DatabaseModule {}
