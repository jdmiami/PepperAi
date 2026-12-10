import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  maskApiKey,
  type AiProviderId,
  type CloudProviderId,
  type VaultCredentialEntry,
  type VaultEntryKind,
  type VaultUnlockedSecret
} from '@pepperai/shared';

const PROVIDER_ENV_VARS: Partial<Record<AiProviderId, string>> = {
  gpuai: 'GPUAI_API_KEY',
  openai: 'OPENAI_API_KEY',
  gemini: 'GEMINI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
  custom: 'PEPPER_CUSTOM_API_KEY'
};

const CLOUD_CREDENTIAL_ENV_VARS: Record<CloudProviderId, readonly string[]> = {
  gpuai: ['GPUAI_API_KEY'],
  fly: ['FLY_API_TOKEN', 'HETZNER_API_TOKEN'],
  homelab: ['PEPPER_HOMELAB_SUNSHINE_PIN'],
  'windows-gpu': ['TENSORDOCK_API_KEY', 'AWS_ACCESS_KEY_ID']
};

const VAULT_TOKEN_TTL_MS = 30 * 60 * 1000; // 30 minutes

interface StoredVaultAuth {
  username: string;
  saltHex: string;
  passwordHashHex: string;
  masterKeyHex: string;
}

interface EncryptedSecretPayload {
  ivHex: string;
  authTagHex: string;
  ciphertextHex: string;
}

interface StoredVaultRecord {
  id: string;
  label: string;
  kind: VaultEntryKind;
  portalUrl?: string;
  username?: string;
  providerId?: AiProviderId;
  maskedSecret?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
  secretEnc?: EncryptedSecretPayload;
}

interface SecretsFileSchema {
  version: 1;
  providerKeys: Partial<Record<AiProviderId, string>>;
  cloudCredentials: Partial<Record<CloudProviderId, string>>;
  vaultAuth?: StoredVaultAuth;
  vaultEntries: StoredVaultRecord[];
}

interface VaultSession {
  username: string;
  expiresAtMs: number;
}

export interface VaultSessionResult {
  username: string;
  vaultToken: string;
  expiresAt: string;
}

export interface AddVaultEntryInput {
  label: string;
  kind: VaultEntryKind;
  portalUrl?: string;
  username?: string;
  providerId?: AiProviderId;
  secret?: string;
  notes?: string;
}

function createEmptySecrets(): SecretsFileSchema {
  return {
    version: 1,
    providerKeys: {},
    cloudCredentials: {},
    vaultEntries: []
  };
}

/**
 * Isolated secret persistence for PepperAi Control Plane.
 * - Stores AI provider API keys, cloud VM provider credentials, scrypt-hashed
 *   parent vault auth, and AES-256-GCM encrypted vault entries ONLY in
 *   `secrets.json` (chmod 0o600).
 * - Never writes raw secrets into `state.json`.
 */
export class SecretsStore {
  private data: SecretsFileSchema;
  private readonly secretsPath?: string;
  private readonly vaultSessions = new Map<string, VaultSession>();

  constructor(secretsPath?: string) {
    this.secretsPath = secretsPath;
    this.data = createEmptySecrets();

    if (secretsPath && fs.existsSync(secretsPath)) {
      try {
        const raw = fs.readFileSync(secretsPath, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<SecretsFileSchema>;
        this.data = {
          version: 1,
          providerKeys:
            parsed.providerKeys && typeof parsed.providerKeys === 'object'
              ? { ...parsed.providerKeys }
              : {},
          cloudCredentials:
            parsed.cloudCredentials && typeof parsed.cloudCredentials === 'object'
              ? { ...parsed.cloudCredentials }
              : {},
          vaultAuth: parsed.vaultAuth,
          vaultEntries: Array.isArray(parsed.vaultEntries) ? parsed.vaultEntries : []
        };
      } catch {
        this.data = createEmptySecrets();
      }
    }
  }

  private save(): void {
    if (!this.secretsPath) return;
    try {
      fs.mkdirSync(path.dirname(this.secretsPath), { recursive: true });
      fs.writeFileSync(this.secretsPath, JSON.stringify(this.data, null, 2), {
        encoding: 'utf-8',
        mode: 0o600
      });
      fs.chmodSync(this.secretsPath, 0o600);
    } catch {
      // Non-fatal in read-only or ephemeral test environments
    }
  }

  // =========================================================================
  // AI Provider API Keys (UI-stored key takes precedence; env var as fallback)
  // =========================================================================
  getProviderKey(providerId: AiProviderId): string | undefined {
    const stored = this.data.providerKeys[providerId]?.trim();
    if (stored) {
      return stored;
    }
    const envVar = PROVIDER_ENV_VARS[providerId];
    if (envVar) {
      const fromEnv = process.env[envVar]?.trim();
      if (fromEnv) {
        return fromEnv;
      }
    }
    return undefined;
  }

  getProviderKeySource(providerId: AiProviderId): 'stored' | 'env' | 'none' {
    if (this.data.providerKeys[providerId]?.trim()) {
      return 'stored';
    }
    const envVar = PROVIDER_ENV_VARS[providerId];
    if (envVar && process.env[envVar]?.trim()) {
      return 'env';
    }
    return 'none';
  }

  setProviderKey(providerId: AiProviderId, rawKey: string): string {
    const trimmed = rawKey.trim();
    if (!trimmed) {
      this.clearProviderKey(providerId);
      return '';
    }
    this.data.providerKeys[providerId] = trimmed;
    this.save();
    return maskApiKey(trimmed);
  }

  clearProviderKey(providerId: AiProviderId): void {
    delete this.data.providerKeys[providerId];
    this.save();
  }

  getMaskedProviderKey(providerId: AiProviderId): string | undefined {
    const key = this.getProviderKey(providerId);
    return key ? maskApiKey(key) : undefined;
  }

  // =========================================================================
  // Cloud VM & Homelab Provider Credentials (UI-stored takes precedence; env fallback)
  // =========================================================================
  getCloudCredential(providerId: CloudProviderId): string | undefined {
    const stored = this.data.cloudCredentials[providerId]?.trim();
    if (stored) {
      return stored;
    }
    const envVars = CLOUD_CREDENTIAL_ENV_VARS[providerId];
    for (const envVar of envVars) {
      const fromEnv = process.env[envVar]?.trim();
      if (fromEnv) {
        return fromEnv;
      }
    }
    return undefined;
  }

  getCloudCredentialSource(providerId: CloudProviderId): 'stored' | 'env' | 'none' {
    if (this.data.cloudCredentials[providerId]?.trim()) {
      return 'stored';
    }
    const envVars = CLOUD_CREDENTIAL_ENV_VARS[providerId];
    for (const envVar of envVars) {
      if (process.env[envVar]?.trim()) {
        return 'env';
      }
    }
    return 'none';
  }

  setCloudCredential(providerId: CloudProviderId, rawCredential: string): string {
    const trimmed = rawCredential.trim();
    if (!trimmed) {
      this.clearCloudCredential(providerId);
      return '';
    }
    this.data.cloudCredentials[providerId] = trimmed;
    this.save();
    return maskApiKey(trimmed);
  }

  clearCloudCredential(providerId: CloudProviderId): void {
    delete this.data.cloudCredentials[providerId];
    this.save();
  }

  getMaskedCloudCredential(providerId: CloudProviderId): string | undefined {
    const cred = this.getCloudCredential(providerId);
    return cred ? maskApiKey(cred) : undefined;
  }

  // =========================================================================
  // Parent Password Vault (scrypt + timingSafeEqual + AES-256-GCM + 30m TTL)
  // =========================================================================
  isVaultConfigured(): boolean {
    return Boolean(this.data.vaultAuth);
  }

  getVaultUsername(): string | undefined {
    return this.data.vaultAuth?.username;
  }

  getVaultEntryCount(): number {
    return this.data.vaultEntries.length;
  }

  private pruneExpiredTokens(): void {
    const now = Date.now();
    for (const [token, session] of this.vaultSessions.entries()) {
      if (session.expiresAtMs <= now) {
        this.vaultSessions.delete(token);
      }
    }
  }

  private issueVaultToken(username: string): VaultSessionResult {
    this.pruneExpiredTokens();
    const vaultToken = `pvault_${crypto.randomBytes(24).toString('hex')}`;
    const expiresAtMs = Date.now() + VAULT_TOKEN_TTL_MS;
    this.vaultSessions.set(vaultToken, { username, expiresAtMs });
    return {
      username,
      vaultToken,
      expiresAt: new Date(expiresAtMs).toISOString()
    };
  }

  setupVault(username: string, password: string): VaultSessionResult {
    if (this.data.vaultAuth) {
      throw new Error('VAULT_ALREADY_CONFIGURED');
    }
    const cleanUser = username.trim();
    if (cleanUser.length < 2 || cleanUser.length > 64) {
      throw new Error('Username must be between 2 and 64 characters');
    }
    if (password.length < 4 || password.length > 256) {
      throw new Error('Password must be at least 4 characters');
    }

    const salt = crypto.randomBytes(16);
    const passwordHash = crypto.scryptSync(password, salt, 64);
    const masterKey = crypto.randomBytes(32);

    this.data.vaultAuth = {
      username: cleanUser,
      saltHex: salt.toString('hex'),
      passwordHashHex: passwordHash.toString('hex'),
      masterKeyHex: masterKey.toString('hex')
    };
    this.save();

    return this.issueVaultToken(cleanUser);
  }

  unlockVault(username: string, password: string): VaultSessionResult | null {
    const auth = this.data.vaultAuth;
    if (!auth) {
      throw new Error('VAULT_NOT_CONFIGURED');
    }

    const cleanUser = username.trim();
    const salt = Buffer.from(auth.saltHex, 'hex');
    const expectedHash = Buffer.from(auth.passwordHashHex, 'hex');
    const candidateHash = crypto.scryptSync(password, salt, 64);

    // Always run timingSafeEqual regardless of username match to avoid timing leaks
    const passwordMatches =
      candidateHash.length === expectedHash.length &&
      crypto.timingSafeEqual(candidateHash, expectedHash);
    const userMatches = auth.username.toLowerCase() === cleanUser.toLowerCase();

    if (!userMatches || !passwordMatches) {
      return null;
    }

    return this.issueVaultToken(auth.username);
  }

  verifyVaultToken(token?: string): boolean {
    if (!token || typeof token !== 'string') return false;
    this.pruneExpiredTokens();
    const session = this.vaultSessions.get(token.trim());
    return Boolean(session && session.expiresAtMs > Date.now());
  }

  private getMasterKey(): Buffer {
    if (!this.data.vaultAuth?.masterKeyHex) {
      throw new Error('VAULT_NOT_CONFIGURED');
    }
    return Buffer.from(this.data.vaultAuth.masterKeyHex, 'hex');
  }

  private encryptSecret(plaintext: string): EncryptedSecretPayload {
    const key = this.getMasterKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return {
      ivHex: iv.toString('hex'),
      authTagHex: authTag.toString('hex'),
      ciphertextHex: encrypted.toString('hex')
    };
  }

  private decryptSecret(payload: EncryptedSecretPayload): string {
    const key = this.getMasterKey();
    const iv = Buffer.from(payload.ivHex, 'hex');
    const authTag = Buffer.from(payload.authTagHex, 'hex');
    const ciphertext = Buffer.from(payload.ciphertextHex, 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  }

  private toPublicEntry(record: StoredVaultRecord): VaultCredentialEntry {
    return {
      id: record.id,
      label: record.label,
      kind: record.kind,
      portalUrl: record.portalUrl,
      username: record.username,
      providerId: record.providerId,
      maskedSecret: record.maskedSecret,
      hasSecret: Boolean(record.secretEnc),
      notes: record.notes,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt
    };
  }

  listVaultEntries(): VaultCredentialEntry[] {
    return this.data.vaultEntries.map((r) => this.toPublicEntry(r));
  }

  addVaultEntry(input: AddVaultEntryInput): VaultCredentialEntry {
    if (!this.data.vaultAuth) {
      throw new Error('VAULT_NOT_CONFIGURED');
    }
    const label = input.label.trim();
    if (!label) {
      throw new Error('Vault entry label is required');
    }

    const now = new Date().toISOString();
    const cleanSecret = typeof input.secret === 'string' && input.secret.length > 0 ? input.secret : undefined;
    const record: StoredVaultRecord = {
      id: `ve-${crypto.randomBytes(5).toString('hex')}`,
      label,
      kind: input.kind,
      portalUrl: input.portalUrl?.trim() || undefined,
      username: input.username?.trim() || undefined,
      providerId: input.providerId,
      maskedSecret: cleanSecret ? maskApiKey(cleanSecret) : undefined,
      notes: input.notes?.trim() || undefined,
      createdAt: now,
      updatedAt: now,
      secretEnc: cleanSecret ? this.encryptSecret(cleanSecret) : undefined
    };

    this.data.vaultEntries.unshift(record);
    this.save();
    return this.toPublicEntry(record);
  }

  revealVaultEntry(id: string): VaultUnlockedSecret | null {
    const record = this.data.vaultEntries.find((e) => e.id === id);
    if (!record) return null;
    const secret = record.secretEnc ? this.decryptSecret(record.secretEnc) : '';
    return {
      id: record.id,
      label: record.label,
      username: record.username,
      secret
    };
  }

  deleteVaultEntry(id: string): boolean {
    const idx = this.data.vaultEntries.findIndex((e) => e.id === id);
    if (idx < 0) return false;
    this.data.vaultEntries.splice(idx, 1);
    this.save();
    return true;
  }
}
