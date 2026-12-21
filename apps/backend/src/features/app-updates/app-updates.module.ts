import { Module, OnModuleInit } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { mountAppUpdates } from './app-updates.controller.js';

@Module({})
export class AppUpdatesModule implements OnModuleInit {
  constructor(private readonly adapter: HttpAdapterHost) {}
  onModuleInit() {
    mountAppUpdates(this.adapter.httpAdapter.getInstance(), process.env.LENS_ANDROID_RELEASE_DIR || '/srv/lens-downloads');
  }
}
