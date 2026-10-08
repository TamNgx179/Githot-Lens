import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Configuration } from '../config/configuration.module.js';
@Module({ imports: [MongooseModule.forRootAsync({ inject: [Configuration], useFactory: (config: Configuration) => {
  config.validate();
  return { uri: config.mongoUri, serverSelectionTimeoutMS: 5000, autoIndex: false };
} })] })
export class DatabaseModule {}
