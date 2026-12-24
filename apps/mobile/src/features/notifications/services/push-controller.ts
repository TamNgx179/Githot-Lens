import type { UserProfile } from '../../auth/types/auth.types';

/**
 * Push opt-in states shown by the UI (owner: Phát).
 * - `blocked`: Android will not show the prompt again; only system Settings can grant it.
 * - `denied`: the user declined this time; asking again later is allowed.
 * - `unconfigured`: server has no FCM credentials; nothing stays registered.
 * - `unsupported`: not an Android development/release build, or no signed-in session.
 */
export type PushState = 'on' | 'off' | 'denied' | 'blocked' | 'unconfigured' | 'unsupported';

export interface PushPermission { granted: boolean; canAskAgain: boolean }

export interface PushPlatform {
  supported(): boolean;
  ensureChannel(): Promise<void>;
  getPermission(): Promise<PushPermission>;
  requestPermission(): Promise<PushPermission>;
  deviceToken(): Promise<string>;
  /** Stable per-install id kept in secure storage; `create` only when registering. */
  installationId(create: boolean): Promise<string | null>;
}

export type PushLanguage = 'en' | 'vi';
export interface PushBackend {
  register(device: { installationId: string; token: string; language?: PushLanguage }): Promise<{ enabled: boolean }>;
  remove(installationId: string): Promise<void>;
  setPreference(enabled: boolean): Promise<UserProfile>;
}

export type PushResult = { state: PushState; profile?: UserProfile };

export class PushController {
  /** Last device token seen, so an echo of the same token is not mistaken for a rotation. */
  private lastToken?: string;

  constructor(private readonly platform: PushPlatform, private readonly backend: PushBackend) {}

  /**
   * True only when a token event carries a token not seen yet. Android also emits the event each time
   * the token is read, so reading and registering again for every event would never stop.
   */
  isNewToken(token: string): boolean {
    if (token === this.lastToken) return false;
    this.lastToken = token;
    return true;
  }

  private async readToken(): Promise<string> {
    return this.lastToken = await this.platform.deviceToken();
  }

  /** Derives the displayed state from the server preference and the current OS permission. */
  async state(pushEnabled: boolean | undefined): Promise<PushState> {
    if (!this.platform.supported()) return 'unsupported';
    const permission = await this.platform.getPermission();
    if (!permission.granted) return permission.canAskAgain ? 'off' : 'blocked';
    return pushEnabled ? 'on' : 'off';
  }

  async enable(language?: PushLanguage): Promise<PushResult> {
    if (!this.platform.supported()) return { state: 'unsupported' };
    await this.platform.ensureChannel();
    let permission = await this.platform.getPermission();
    if (!permission.granted) {
      if (!permission.canAskAgain) return { state: 'blocked' };
      permission = await this.platform.requestPermission();
      if (!permission.granted) return { state: permission.canAskAgain ? 'denied' : 'blocked' };
    }
    const device = { installationId: (await this.platform.installationId(true))!, token: await this.readToken(), ...(language ? { language } : {}) };
    const registered = await this.backend.register(device);
    if (!registered.enabled) {
      // No sender on the server: do not leave a token behind or claim notifications are on.
      await this.backend.remove(device.installationId).catch(() => undefined);
      return { state: 'unconfigured' };
    }
    try {
      return { state: 'on', profile: await this.backend.setPreference(true) };
    } catch (error) {
      await this.backend.remove(device.installationId).catch(() => undefined);
      throw error;
    }
  }

  /** Preference off first so the server stops sending even if device removal later fails. */
  async disable(): Promise<PushResult> {
    const profile = await this.backend.setPreference(false);
    await this.removeDevice().catch(() => undefined);
    return { state: 'off', profile };
  }

  /** Sign-out/account switch: unbind this install without touching the account preference. */
  async removeDevice(): Promise<void> {
    const id = await this.platform.installationId(false);
    if (id) await this.backend.remove(id);
  }

  /** App start, token rotation or a new app language: refresh the binding only for opted-in users with permission. */
  async refresh(pushEnabled: boolean | undefined, token?: string, language?: PushLanguage): Promise<boolean> {
    if (!pushEnabled || !this.platform.supported()) return false;
    if (!(await this.platform.getPermission()).granted) return false;
    const installationId = (await this.platform.installationId(true))!;
    const result = await this.backend.register({ installationId, token: token ?? await this.readToken(), ...(language ? { language } : {}) });
    return result.enabled;
  }
}
