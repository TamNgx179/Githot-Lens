import { openDatabaseAsync } from 'expo-sqlite';
import { randomUUID } from 'expo-crypto';
import { LocalFeatureRuntime } from './local-feature-runtime';
import { cleanupCalendarOwner } from '../features/calendar/services/calendar-owner-cleanup';

export const localFeatures = new LocalFeatureRuntime(() => openDatabaseAsync('lens-local.db'), randomUUID, cleanupCalendarOwner);
