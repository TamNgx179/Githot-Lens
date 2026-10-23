import { openDatabaseAsync } from 'expo-sqlite';
import { randomUUID } from 'expo-crypto';
import { LocalFeatureRuntime } from './local-feature-runtime';

export const localFeatures = new LocalFeatureRuntime(() => openDatabaseAsync('lens-local.db'), randomUUID);
