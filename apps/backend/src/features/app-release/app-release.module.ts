import { Module } from '@nestjs/common';
import { AppReleaseController } from './app-release.controller.js';
@Module({ controllers: [AppReleaseController] })
export class AppReleaseModule {}
