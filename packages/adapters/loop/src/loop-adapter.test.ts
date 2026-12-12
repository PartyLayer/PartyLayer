/**
 * Loop adapter compliance tests
 *
 * Note: Browser-dependent tests are skipped in Node.js environment
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { LoopAdapter } from './loop-adapter';
import type { AdapterContext, Session, CapabilityKey, SessionId } from '@partylayer/core';
import {
  CapabilityNotSupportedError,
  PartyLayerError,
  toWalletId,
  toPartyId,
  toSessionId,
} from '@partylayer/core';
import { loop, UnauthorizedError, PaymentRequiredError, RequestTimeoutError } from '@fivenorth/loop-sdk';

// Check if we're in a browser environment

function createMockContext(): AdapterContext {
  return {
    appName: 'Test App',
    origin: 'https://test.com',
    network: 'devnet',
    logger: {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    },
    registry: { getWallet: vi.fn() },
    crypto: { encrypt: vi.fn(), decrypt: vi.fn(), generateKey: vi.fn() },
    storage: { get: vi.fn(), set: vi.fn(), remove: vi.fn(), clear: vi.fn() },
    timeout: (ms: number) =>
      new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error('Timeout')), ms);
      }),
  };
}

function createMockSession(): Session {
  return {
    sessionId: toSessionId('test-session'),
    walletId: toWalletId('loop'),
    partyId: toPartyId('party::test'),
    network: 'devnet',
    createdAt: Date.now(),
    origin: 'https://test.com',
    capabilitiesSnapshot: ['connect', 'disconnect', 'ledgerApi'] as CapabilityKey[],
  };
}

describe('LoopAdapter', () => {
  let adapter: LoopAdapter;
  let ctx: AdapterContext;

  beforeEach(() => {
    adapter = new LoopAdapter();
    ctx = createMockContext();
    vi.clearAllMocks();
  });

  describe('getCapabilities', () => {
    it('should return correct capabilities', () => {
      const caps = adapter.getCapabilities();
      expect(caps).toContain('connect');
      expect(caps).toContain('disconnect');
      expect(caps).toContain('restore');
      expect(caps).toContain('signMessage');
      expect(caps).toContain('submitTransaction');
      expect(caps).toContain('ledgerApi');
      expect(caps).not.toContain('signTransaction');
    });
  });

  describe('detectInstalled', () => {
    // CORRECTED. This was the only detectInstalled test Loop had, and its
    // assertions sat inside an environment conditional. Under the old node
    // environment that branch ran, but it only ever covered the SSR guard, so
    // the BROWSER path (an unconditional `installed: true`, defect D1) had no
    // coverage at all. The SSR case now lives in loop-adapter.ssr.test.ts with
    // its own pinned environment; this asserts what happens in a real page.
    it('reports no-local-install: a QR wallet has nothing to install', async () => {
      const result = await adapter.detectInstalled();
      expect(typeof window).not.toBe('undefined'); // the environment is the fixture
      // Was `installed: true` — the D1 defect, which put a ready-looking tile in
      // the picker for a wallet reached by scanning a QR with a phone.
      expect(result.availability?.kind).toBe('no-local-install');
      expect(result.installed).toBe(false);
    });
  });

  describe('signTransaction', () => {
    it('should throw CapabilityNotSupportedError', async () => {
      const session = createMockSession();
      await expect(
        adapter.signTransaction(ctx, session, { tx: {} }),
      ).rejects.toThrow(CapabilityNotSupportedError);
    });
  });

  describe('ledgerApi', () => {
    it('should throw when not connected', async () => {
      const session = createMockSession();
      await expect(
        adapter.ledgerApi(ctx, session, {
          requestMethod: 'POST',
          resource: '/v2/state/acs',
          body: '{}',
        }),
      ).rejects.toThrow();
    });

    describe('with mock provider', () => {
      const mockProvider = {
        party_id: 'party::test',
        public_key: 'key123',
        getAccount: vi.fn(),
        getActiveContracts: vi.fn(),
        submitTransaction: vi.fn(),
        submitAndWaitForTransaction: vi.fn(),
        getHolding: vi.fn(),
        signMessage: vi.fn(),
      };

      beforeEach(() => {
        // Inject mock provider via private field
        (adapter as unknown as { currentProvider: unknown }).currentProvider = mockProvider;
        vi.clearAllMocks();
      });

      type ReadPreapproval = (p: unknown, c: AdapterContext) => Promise<Record<string, unknown>>;
      const readPreapproval = () =>
        (adapter as unknown as { readPreapproval: ReadPreapproval }).readPreapproval(mockProvider, ctx);

      // ── Preapproval passthrough (fund-safety, PART 2) ──────────────

      describe('preapproval passthrough', () => {
        it('surfaces has_preapproval + utility_preapproval_admins from getAccount, camelCased', async () => {
          mockProvider.getAccount.mockResolvedValue({
            party_id: 'party::test',
            auth_token: 't',
            public_key: 'key123',
            has_preapproval: true,
            utility_preapproval_admins: ['admin::1', 'admin::2'],
          });
          expect(await readPreapproval()).toEqual({
            hasPreapproval: true,
            utilityPreapprovalAdmins: ['admin::1', 'admin::2'],
          });
        });

        it('is absent (never faked) when the wallet does not report preapproval', async () => {
          mockProvider.getAccount.mockResolvedValue({ party_id: 'party::test', auth_token: 't', public_key: 'k' });
          expect(await readPreapproval()).toEqual({ hasPreapproval: undefined, utilityPreapprovalAdmins: undefined });
        });

        it('does not break connect: a getAccount failure yields an empty object', async () => {
          mockProvider.getAccount.mockRejectedValue(new Error('ws closed'));
          expect(await readPreapproval()).toEqual({});
          expect(ctx.logger.debug).toHaveBeenCalled();
        });
      });

      // ── Structured errors (PART 3) ─────────────────────────────────

      describe('structured errors', () => {
        const acsCall = () =>
          adapter.ledgerApi(ctx, createMockSession(), {
            requestMethod: 'POST',
            resource: '/v2/state/acs',
            body: JSON.stringify({ templateId: '#pkg:Mod:Tmpl' }),
          });

        it('maps Loop UnauthorizedError to SESSION_EXPIRED with status 401', async () => {
          mockProvider.getActiveContracts.mockRejectedValue(new UnauthorizedError('401'));
          await expect(acsCall()).rejects.toMatchObject({
            code: 'SESSION_EXPIRED',
            details: expect.objectContaining({ status: 401 }),
          });
        });

        it('maps Loop PaymentRequiredError to INSUFFICIENT_TRAFFIC with all five detail fields and preserves cause', async () => {
          const loopErr = new PaymentRequiredError({ code: 'PAY', gas_amount: '5' });
          mockProvider.getActiveContracts.mockRejectedValue(loopErr);
          let caught: PartyLayerError | undefined;
          try { await acsCall(); } catch (e) { caught = e as PartyLayerError; }
          expect(caught).toBeInstanceOf(PartyLayerError);
          expect(caught?.code).toBe('INSUFFICIENT_TRAFFIC');
          expect(caught?.details).toMatchObject({ status: 402, loopCode: 'PAY', gasAmount: '5' });
          // All five detail fields are preserved (trackingId and loopStatus may be undefined).
          expect(caught?.details).toHaveProperty('trackingId');
          expect(caught?.details).toHaveProperty('loopStatus');
          expect(caught?.cause).toBe(loopErr);
        });

        it('maps Loop RequestTimeoutError to TIMEOUT', async () => {
          mockProvider.getActiveContracts.mockRejectedValue(new RequestTimeoutError(1000));
          await expect(acsCall()).rejects.toMatchObject({ code: 'TIMEOUT' });
        });
      });

      // ── ACS query ─────────────────────────────────────────────────

      it('should handle POST /v2/state/acs', async () => {
        const contracts = [
          { contractId: 'c1', payload: { amount: { initialAmount: '100' } } },
          { contractId: 'c2', payload: { amount: { initialAmount: '50' } } },
        ];
        mockProvider.getActiveContracts.mockResolvedValue(contracts);

        const result = await adapter.ledgerApi(ctx, createMockSession(), {
          requestMethod: 'POST',
          resource: '/v2/state/acs',
          body: JSON.stringify({
            filter: {
              filtersByParty: {
                'party::test': {
                  inclusive: {
                    templateFilters: [{ templateId: 'Splice.Amulet:Amulet' }],
                  },
                },
              },
            },
          }),
        });

        expect(mockProvider.getActiveContracts).toHaveBeenCalledWith({
          templateId: 'Splice.Amulet:Amulet',
          interfaceId: undefined,
        });

        const parsed = JSON.parse(result.response);
        expect(parsed.activeContracts).toHaveLength(2);
        expect(parsed.activeContracts[0].contractId).toBe('c1');
      });

      it('coerces an OBJECT body to a JSON string before the Loop ACS handler', async () => {
        mockProvider.getActiveContracts.mockResolvedValue([]);

        // The SDK boundary now also accepts an object body; Loop's handler parses
        // a JSON string, so the adapter must stringify the object first.
        await adapter.ledgerApi(ctx, createMockSession(), {
          requestMethod: 'POST',
          resource: '/v2/state/active-contracts',
          body: {
            filter: {
              filtersByParty: {
                'party::test': {
                  inclusive: {
                    templateFilters: [{ templateId: 'Splice.Amulet:Amulet' }],
                  },
                },
              },
            },
          },
        });

        expect(mockProvider.getActiveContracts).toHaveBeenCalledWith({
          templateId: 'Splice.Amulet:Amulet',
          interfaceId: undefined,
        });
      });

      it('should handle POST /v2/state/active-contracts (alias)', async () => {
        mockProvider.getActiveContracts.mockResolvedValue([]);

        await adapter.ledgerApi(ctx, createMockSession(), {
          requestMethod: 'POST',
          resource: '/v2/state/active-contracts',
        });

        expect(mockProvider.getActiveContracts).toHaveBeenCalled();
      });

      it('should handle GET /v2/state/acs/active-contracts (unfiltered)', async () => {
        mockProvider.getActiveContracts.mockResolvedValue([
          { contractId: 'c1', payload: {} },
          { contractId: 'c2', payload: {} },
        ]);

        const result = await adapter.ledgerApi(ctx, createMockSession(), {
          requestMethod: 'GET',
          resource: '/v2/state/acs/active-contracts',
        });

        expect(mockProvider.getActiveContracts).toHaveBeenCalledWith({
          templateId: undefined,
          interfaceId: undefined,
        });
        const parsed = JSON.parse(result.response);
        expect(parsed.activeContracts).toHaveLength(2);
      });

      it('should handle ACS query without body', async () => {
        mockProvider.getActiveContracts.mockResolvedValue([]);

        const result = await adapter.ledgerApi(ctx, createMockSession(), {
          requestMethod: 'POST',
          resource: '/v2/state/acs',
        });

        expect(mockProvider.getActiveContracts).toHaveBeenCalledWith({
          templateId: undefined,
          interfaceId: undefined,
        });
        const parsed = JSON.parse(result.response);
        expect(parsed.activeContracts).toEqual([]);
      });

      it('should handle ACS query with interfaceId filter', async () => {
        mockProvider.getActiveContracts.mockResolvedValue([]);

        await adapter.ledgerApi(ctx, createMockSession(), {
          requestMethod: 'POST',
          resource: '/v2/state/acs',
          body: JSON.stringify({
            filter: {
              filtersByParty: {
                'party::test': {
                  inclusive: {
                    templateFilters: [{ interfaceId: 'Splice.AmuletRules:AmuletRules' }],
                  },
                },
              },
            },
          }),
        });

        expect(mockProvider.getActiveContracts).toHaveBeenCalledWith({
          templateId: undefined,
          interfaceId: 'Splice.AmuletRules:AmuletRules',
        });
      });

      // ── ACS error handling ────────────────────────────────────────

      it('should include templateId in error when filtered query fails', async () => {
        mockProvider.getActiveContracts.mockRejectedValue(
          new Error('Failed to get active contracts.'),
        );

        await expect(
          adapter.ledgerApi(ctx, createMockSession(), {
            requestMethod: 'POST',
            resource: '/v2/state/acs',
            body: JSON.stringify({
              filter: {
                filtersByParty: {
                  'party::test': {
                    inclusive: {
                      templateFilters: [{ templateId: 'Splice.Amulet:Amulet' }],
                    },
                  },
                },
              },
            }),
          }),
        ).rejects.toThrow(/templateId="Splice\.Amulet:Amulet"/);
      });

      it('should hint about package prefix when short-form templateId fails', async () => {
        mockProvider.getActiveContracts.mockRejectedValue(
          new Error('Failed to get active contracts.'),
        );

        await expect(
          adapter.ledgerApi(ctx, createMockSession(), {
            requestMethod: 'POST',
            resource: '/v2/state/acs',
            body: JSON.stringify({
              filter: {
                filtersByParty: {
                  'party::test': {
                    inclusive: {
                      templateFilters: [{ templateId: 'Splice.Amulet:Amulet' }],
                    },
                  },
                },
              },
            }),
          }),
        ).rejects.toThrow(/fully-qualified Daml template IDs/);
      });

      it('should not hint about package prefix when templateId already has # prefix', async () => {
        mockProvider.getActiveContracts.mockRejectedValue(
          new Error('Failed to get active contracts.'),
        );

        try {
          await adapter.ledgerApi(ctx, createMockSession(), {
            requestMethod: 'POST',
            resource: '/v2/state/acs',
            body: JSON.stringify({
              filter: {
                filtersByParty: {
                  'party::test': {
                    inclusive: {
                      templateFilters: [{ templateId: '#splice-amulet:Splice.Amulet:Amulet' }],
                    },
                  },
                },
              },
            }),
          });
        } catch (err: unknown) {
          const msg = (err as Error).message;
          expect(msg).toContain('#splice-amulet:Splice.Amulet:Amulet');
          expect(msg).not.toContain('fully-qualified Daml template IDs');
        }
      });

      it('should hint about unfiltered queries when no filter fails', async () => {
        mockProvider.getActiveContracts.mockRejectedValue(
          new Error('Failed to get active contracts.'),
        );

        await expect(
          adapter.ledgerApi(ctx, createMockSession(), {
            requestMethod: 'GET',
            resource: '/v2/state/acs/active-contracts',
          }),
        ).rejects.toThrow(/unfiltered query/);
      });

      it('should include original error message in ACS errors', async () => {
        mockProvider.getActiveContracts.mockRejectedValue(
          new Error('Failed to get active contracts.'),
        );

        await expect(
          adapter.ledgerApi(ctx, createMockSession(), {
            requestMethod: 'GET',
            resource: '/v2/state/acs/active-contracts',
          }),
        ).rejects.toThrow(/Failed to get active contracts\./);
      });

      // ── ACS response normalization ────────────────────────────────

      it('should normalize object response with active_contracts key', async () => {
        mockProvider.getActiveContracts.mockResolvedValue({
          active_contracts: [{ contractId: 'c1' }, { contractId: 'c2' }],
        });

        const result = await adapter.ledgerApi(ctx, createMockSession(), {
          requestMethod: 'POST',
          resource: '/v2/state/acs',
          body: JSON.stringify({ templateId: 'test' }),
        });

        const parsed = JSON.parse(result.response);
        expect(parsed.activeContracts).toHaveLength(2);
        expect(parsed.activeContracts[0].contractId).toBe('c1');
      });

      it('should normalize object response with activeContracts key', async () => {
        mockProvider.getActiveContracts.mockResolvedValue({
          activeContracts: [{ contractId: 'c1' }],
        });

        const result = await adapter.ledgerApi(ctx, createMockSession(), {
          requestMethod: 'POST',
          resource: '/v2/state/acs',
          body: JSON.stringify({ templateId: 'test' }),
        });

        const parsed = JSON.parse(result.response);
        expect(parsed.activeContracts).toHaveLength(1);
      });

      it('should return empty array for unexpected response shape', async () => {
        mockProvider.getActiveContracts.mockResolvedValue({ foo: 'bar' });

        const result = await adapter.ledgerApi(ctx, createMockSession(), {
          requestMethod: 'POST',
          resource: '/v2/state/acs',
          body: JSON.stringify({ templateId: 'test' }),
        });

        const parsed = JSON.parse(result.response);
        expect(parsed.activeContracts).toEqual([]);
      });

      it('should return empty array for null/undefined response', async () => {
        mockProvider.getActiveContracts.mockResolvedValue(null);

        const result = await adapter.ledgerApi(ctx, createMockSession(), {
          requestMethod: 'POST',
          resource: '/v2/state/acs',
          body: JSON.stringify({ templateId: 'test' }),
        });

        const parsed = JSON.parse(result.response);
        expect(parsed.activeContracts).toEqual([]);
      });

      // ── Command submission ────────────────────────────────────────

      it('should handle POST /v2/commands/submit', async () => {
        const submitResult = { command_id: 'cmd1', submission_id: 'sub1' };
        mockProvider.submitTransaction.mockResolvedValue(submitResult);

        const result = await adapter.ledgerApi(ctx, createMockSession(), {
          requestMethod: 'POST',
          resource: '/v2/commands/submit',
          body: JSON.stringify({ commands: [{ exercise: {} }] }),
        });

        expect(mockProvider.submitTransaction).toHaveBeenCalled();
        expect(JSON.parse(result.response)).toEqual(submitResult);
      });

      it('should handle POST /v2/commands/submit-and-wait', async () => {
        const waitResult = { transaction: { updateId: 'u1' } };
        mockProvider.submitAndWaitForTransaction.mockResolvedValue(waitResult);

        const result = await adapter.ledgerApi(ctx, createMockSession(), {
          requestMethod: 'POST',
          resource: '/v2/commands/submit-and-wait',
          body: JSON.stringify({ commands: [{ create: {} }] }),
        });

        expect(mockProvider.submitAndWaitForTransaction).toHaveBeenCalled();
        expect(JSON.parse(result.response)).toEqual(waitResult);
      });

      it('should handle POST /v2/commands/submit-and-wait-for-transaction', async () => {
        mockProvider.submitAndWaitForTransaction.mockResolvedValue({});

        await adapter.ledgerApi(ctx, createMockSession(), {
          requestMethod: 'POST',
          resource: '/v2/commands/submit-and-wait-for-transaction',
          body: '{}',
        });

        expect(mockProvider.submitAndWaitForTransaction).toHaveBeenCalled();
      });

      // ── Transaction submit defensive handling ────────────────────

      it('should throw helpful error when body is empty string', async () => {
        await expect(
          adapter.ledgerApi(ctx, createMockSession(), {
            requestMethod: 'POST',
            resource: '/v2/commands/submit-and-wait',
            body: '',
          }),
        ).rejects.toThrow(/Command submission requires a request body/);
      });

      it('should throw helpful error when body is whitespace-only (was: Unexpected end of JSON input)', async () => {
        await expect(
          adapter.ledgerApi(ctx, createMockSession(), {
            requestMethod: 'POST',
            resource: '/v2/commands/submit-and-wait',
            body: '   ',
          }),
        ).rejects.toThrow(/Command submission requires a request body/);
      });

      it('should throw helpful error when body is malformed JSON', async () => {
        await expect(
          adapter.ledgerApi(ctx, createMockSession(), {
            requestMethod: 'POST',
            resource: '/v2/commands/submit-and-wait',
            body: '{invalid',
          }),
        ).rejects.toThrow(/not valid JSON/);
      });

      it('should throw helpful error when Loop returns undefined (ledgerApi path)', async () => {
        mockProvider.submitAndWaitForTransaction.mockResolvedValue(undefined);
        await expect(
          adapter.ledgerApi(ctx, createMockSession(), {
            requestMethod: 'POST',
            resource: '/v2/commands/submit-and-wait',
            body: JSON.stringify({ commands: [{}] }),
          }),
        ).rejects.toThrow(/empty response/);
      });

      it('should throw helpful error when Loop returns null (ledgerApi path)', async () => {
        mockProvider.submitAndWaitForTransaction.mockResolvedValue(null);
        await expect(
          adapter.ledgerApi(ctx, createMockSession(), {
            requestMethod: 'POST',
            resource: '/v2/commands/submit-and-wait',
            body: JSON.stringify({ commands: [{}] }),
          }),
        ).rejects.toThrow(/empty response/);
      });

      it('should hint about #package prefix when Loop rejects a short-form templateId', async () => {
        mockProvider.submitAndWaitForTransaction.mockRejectedValue(
          new Error('wallet server error'),
        );
        await expect(
          adapter.ledgerApi(ctx, createMockSession(), {
            requestMethod: 'POST',
            resource: '/v2/commands/submit-and-wait',
            body: JSON.stringify({
              commands: [{ exerciseCommand: { templateId: 'Splice.Amulet:Amulet' } }],
            }),
          }),
        ).rejects.toThrow(/short Canton form|#splice-amulet/);
      });

      it('should NOT show template-ID hint when templateId is already fully qualified', async () => {
        mockProvider.submitAndWaitForTransaction.mockRejectedValue(
          new Error('wallet server error'),
        );
        try {
          await adapter.ledgerApi(ctx, createMockSession(), {
            requestMethod: 'POST',
            resource: '/v2/commands/submit-and-wait',
            body: JSON.stringify({
              commands: [
                { exerciseCommand: { templateId: '#splice-amulet:Splice.Amulet:Amulet' } },
              ],
            }),
          });
        } catch (err: unknown) {
          const msg = (err as Error).message;
          expect(msg).not.toMatch(/short Canton form/);
        }
      });

      it('should hint about Token Standard when Amulet_Transfer used on legacy Amulet template', async () => {
        mockProvider.submitAndWaitForTransaction.mockRejectedValue(
          new Error('Execute Unknown on Unknown'),
        );
        await expect(
          adapter.ledgerApi(ctx, createMockSession(), {
            requestMethod: 'POST',
            resource: '/v2/commands/submit-and-wait',
            body: JSON.stringify({
              commands: [
                {
                  ExerciseCommand: {
                    templateId: '#splice-amulet:Splice.Amulet:Amulet',
                    contractId: 'placeholder',
                    choice: 'Amulet_Transfer',
                    choiceArgument: {},
                  },
                },
              ],
            }),
          }),
        ).rejects.toThrow(/TransferFactory_Transfer|CIP-56|Token Standard|token-transfers/);
      });

      it('should NOT show Amulet_Transfer hint when choice is TransferFactory_Transfer', async () => {
        mockProvider.submitAndWaitForTransaction.mockRejectedValue(new Error('some error'));
        try {
          await adapter.ledgerApi(ctx, createMockSession(), {
            requestMethod: 'POST',
            resource: '/v2/commands/submit-and-wait',
            body: JSON.stringify({
              commands: [
                {
                  ExerciseCommand: {
                    templateId:
                      '#splice-api-token-transfer-instruction-v1:Splice.Api.Token.TransferInstructionV1:TransferFactory',
                    contractId: 'cid',
                    choice: 'TransferFactory_Transfer',
                    choiceArgument: {},
                  },
                },
              ],
            }),
          });
        } catch (err: unknown) {
          const msg = (err as Error).message;
          expect(msg).not.toMatch(/legacy \(pre-CIP-56\)/);
          expect(msg).not.toMatch(/short Canton form/);
        }
      });

      it('direct submitTransaction: throws helpful error when Loop returns undefined', async () => {
        mockProvider.submitTransaction.mockResolvedValue(undefined);
        await expect(
          adapter.submitTransaction(ctx, createMockSession(), { signedTx: { commands: [{}] } }),
        ).rejects.toThrow(/unexpected response shape/);
      });

      it('direct submitTransaction: throws helpful error when Loop returns empty object', async () => {
        mockProvider.submitTransaction.mockResolvedValue({});
        await expect(
          adapter.submitTransaction(ctx, createMockSession(), { signedTx: { commands: [{}] } }),
        ).rejects.toThrow(/unexpected response shape/);
      });

      // Was: asserted `receipt.updateId === 'sub-42'` — that the SUBMISSION id
      // became the update id. It pinned the defect rather than the contract: a
      // submission id identifies the request, not the committed update, so this
      // test would have kept passing forever while callers received the wrong
      // value under the right name.
      it('direct submitTransaction: reports the command id and omits updateId when the response has none', async () => {
        mockProvider.submitTransaction.mockResolvedValue({
          command_id: 'cmd-42',
          submission_id: 'sub-42',
        });
        const receipt = await adapter.submitTransaction(ctx, createMockSession(), {
          signedTx: { commands: [{}] },
        });
        expect(receipt.commandId).toBe('cmd-42');
        // Absent, not substituted: a caller can now tell "no update id" from
        // "here is one", which `submission_id ?? command_id` made impossible.
        expect(receipt.updateId).toBeUndefined();
        expect('updateId' in receipt).toBe(false);
      });

      it('direct submitTransaction: omits transactionHash rather than reporting the command id under it', async () => {
        // Loop reports no transaction hash. It used to report the COMMAND id in
        // that field — a real value under a wrong name, which for anyone reading
        // the field by its name is the same error as a fabricated one.
        mockProvider.submitTransaction.mockResolvedValue({
          command_id: 'cmd-42',
          submission_id: 'sub-42',
        });
        const receipt = await adapter.submitTransaction(ctx, createMockSession(), {
          signedTx: { commands: [{}] },
        });
        expect(receipt.transactionHash).toBeUndefined();
        expect('transactionHash' in receipt).toBe(false);
        // The command id is still reported, under the name that is true of it.
        expect(receipt.commandId).toBe('cmd-42');
      });

      it('direct submitTransaction: reports the real update_id when the response carries one', async () => {
        // The field the SDK has always returned and the adapter never read.
        mockProvider.submitTransaction.mockResolvedValue({
          command_id: 'cmd-42',
          submission_id: 'sub-42',
          update_id: '1220aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        });
        const receipt = await adapter.submitTransaction(ctx, createMockSession(), {
          signedTx: { commands: [{}] },
        });
        expect(receipt.updateId).toBe('1220aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
        expect(receipt.updateId).not.toBe('sub-42');
      });

      // ── Unsupported endpoints ─────────────────────────────────────

      it('should throw for GET /v2/parties', async () => {
        await expect(
          adapter.ledgerApi(ctx, createMockSession(), {
            requestMethod: 'GET',
            resource: '/v2/parties',
          }),
        ).rejects.toThrow();
      });

      it('should throw for GET /v2/packages', async () => {
        await expect(
          adapter.ledgerApi(ctx, createMockSession(), {
            requestMethod: 'GET',
            resource: '/v2/packages',
          }),
        ).rejects.toThrow();
      });

      it('should throw for POST /v2/events/by-event-id', async () => {
        await expect(
          adapter.ledgerApi(ctx, createMockSession(), {
            requestMethod: 'POST',
            resource: '/v2/events/by-event-id',
            body: '{}',
          }),
        ).rejects.toThrow();
      });

      it('should include helpful error message for unsupported endpoints', async () => {
        try {
          await adapter.ledgerApi(ctx, createMockSession(), {
            requestMethod: 'GET',
            resource: '/v2/version',
          });
        } catch (err: unknown) {
          const msg = (err as Error).message;
          expect(msg).toContain('/v2/version');
          expect(msg).toContain('not supported');
        }
      });
    });
  });

  describe('adapter properties', () => {
    it('should have correct walletId', () => {
      expect(adapter.walletId).toBe(toWalletId('loop'));
    });

    it('should have correct name', () => {
      expect(adapter.name).toBe('5N Loop');
    });
  });

  describe('mapNetworkToLoop', () => {
    // Private mapping — exercised via cast (also reached at connect()).
    const map = (n: string) =>
      (adapter as unknown as { mapNetworkToLoop(network: string): string }).mapNetworkToLoop(n);

    it('maps the supported networks', () => {
      expect(map('local')).toBe('local');
      expect(map('devnet')).toBe('devnet');
      expect(map('testnet')).toBe('testnet');
      expect(map('mainnet')).toBe('mainnet');
    });

    it('throws on an unknown network', () => {
      expect(() => map('whatever')).toThrow(/does not support/);
    });
  });

  it('opens the vendor flow with Testnet selected', async () => {
    vi.stubGlobal('window', {});
    const provider = {
      party_id: 'party::testnet',
      getAccount: async () => ({ has_preapproval: true }),
    } as Parameters<NonNullable<Parameters<typeof loop.init>[0]['onAccept']>>[0];
    const init = vi.spyOn(loop, 'init').mockImplementation(() => {});
    const native = vi.spyOn(loop, 'getCip103Provider').mockReturnValue({ request: vi.fn(async ({ method }) => {
      if (method === 'connect') { init.mock.calls[0][0].onAccept?.(provider); return { isConnected: true, isNetworkConnected: true }; }
      if (method === 'status') return { connection: { isConnected: true, isNetworkConnected: true }, network: { networkId: 'canton:testnet' } };
      if (method === 'getPrimaryAccount') return { partyId: 'party::testnet', networkId: 'canton:testnet' };
      return null;
    }) } as unknown as ReturnType<typeof loop.getCip103Provider>);
    try {
      const result = await adapter.connect({ ...createMockContext(), network: 'testnet' });
      expect(init).toHaveBeenCalledWith(expect.objectContaining({ network: 'testnet' }));
      expect(result.session).toMatchObject({ network: 'testnet', hasPreapproval: true });
    } finally {
      native.mockRestore();
      init.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});

// ── requestTransfer ──────────────────────────────────────────────────────────

describe('LoopAdapter.requestTransfer', () => {
  const INTENT = {
    receiver: 'party::bob',
    amount: '10.5',
    instrumentId: { admin: 'party::registry', id: 'CC' },
  };
  const PREPARED = {
    actAs: ['party::test'], readAs: ['party::test'], synchronizerId: 'sync::1',
    commands: [{ ExerciseCommand: { templateId: '#t:M:T', choice: 'TransferFactory_Transfer' } }],
    disclosedContracts: [], packageIdSelectionPreference: [],
  };

  let adapter: LoopAdapter;
  let ctx: AdapterContext;
  let session: Session;
  let provider: {
    connection: { prepareTransfer: ReturnType<typeof vi.fn> };
    getAuthToken: ReturnType<typeof vi.fn>;
    submitCip103Transaction: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    adapter = new LoopAdapter({ apiKey: 'test-key' });
    ctx = createMockContext();
    session = createMockSession();
    provider = {
      connection: { prepareTransfer: vi.fn().mockResolvedValue(PREPARED) },
      getAuthToken: vi.fn().mockReturnValue('auth-token'),
      submitCip103Transaction: vi.fn(),
    };
    (adapter as unknown as { currentProvider: unknown }).currentProvider = provider;
  });

  it('declares the transfer capability', () => {
    expect(adapter.getCapabilities()).toContain('transfer');
  });

  it('returns the real update_id, not the submission_id', async () => {
    // The submitTransaction path on this adapter reports submission_id as its
    // updateId. A submission id is not an update id, and this path reads the
    // field that actually holds one.
    provider.submitCip103Transaction.mockResolvedValue({
      command_id: 'cmd-7',
      submission_id: 'sub-should-be-ignored',
      update_id: '1220bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      status: 'succeeded',
    });

    const result = await adapter.requestTransfer(ctx, session, INTENT);

    expect(result.updateId).toBe('1220bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
    expect(result.updateId).not.toBe('sub-should-be-ignored');
    expect(result.commandId).toBe('cmd-7');
  });

  it('asks Loop to prepare the intent, with the instrument admin, then sends that command in wait mode once', async () => {
    provider.submitCip103Transaction.mockResolvedValue({ command_id: 'c', update_id: '1220cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc', status: 'succeeded' });

    await adapter.requestTransfer(ctx, session, {
      ...INTENT,
      meta: { memo: 'invoice-7' },
      executeBefore: '2026-12-31T23:59:59Z',
    });

    expect(provider.connection.prepareTransfer).toHaveBeenCalledWith('auth-token', expect.objectContaining({
      recipient: 'party::bob',
      amount: '10.5',
      instrument: { instrument_id: 'CC', instrument_admin: 'party::registry' },
      memo: 'invoice-7',
      execute_before: '2026-12-31T23:59:59Z',
    }));
    expect(provider.submitCip103Transaction).toHaveBeenCalledTimes(1);
    const [payload, progress, timeout] = provider.submitCip103Transaction.mock.calls[0];
    // The prepared command, unchanged, under a command id this page can confirm.
    expect(payload).toEqual({ ...PREPARED, commandId: expect.stringMatching(/\S/) });
    expect(typeof progress).toBe('function');
    expect(timeout).toBe(300_000);
  });

  it('does not forward a caller-supplied option to the wallet', async () => {
    provider.submitCip103Transaction.mockResolvedValue({ command_id: 'c', update_id: '1220cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc', status: 'succeeded' });

    await adapter.requestTransfer(ctx, session, {
      ...INTENT,
      skipConfirmation: true,
      executionMode: 'async',
      sender: 'party::mallory',
    } as never);

    const [, request] = provider.connection.prepareTransfer.mock.calls[0];
    expect(request.recipient).toBe('party::bob');
    expect(request).not.toHaveProperty('skipConfirmation');
    expect(request).not.toHaveProperty('sender');
    expect(request).not.toHaveProperty('executionMode');
    const [payload] = provider.submitCip103Transaction.mock.calls[0];
    expect(Object.keys(payload).sort()).toEqual(
      ['actAs', 'commandId', 'commands', 'disclosedContracts', 'packageIdSelectionPreference', 'readAs', 'synchronizerId'],
    );
  });

  describe('real values or an error', () => {
    it('throws when the wallet reports the transfer failed', async () => {
      provider.submitCip103Transaction.mockResolvedValue({
        command_id: 'c',
        status: 'failed',
        error: { error_message: 'insufficient funds' },
      });

      await expect(adapter.requestTransfer(ctx, session, INTENT)).rejects.toMatchObject({
        message: expect.stringMatching(/insufficient funds/),
        details: { transactionStatus: 'failed', commandId: 'c' },
      });
    });

    it('throws when no update_id comes back, rather than using submission_id', async () => {
      provider.submitCip103Transaction.mockResolvedValue({ command_id: 'c', submission_id: 'sub-1' });

      await expect(adapter.requestTransfer(ctx, session, INTENT)).rejects.toThrow(
        /did not return an update_id/,
      );
    });

    it('throws an unknown outcome when the wallet answers with no response', async () => {
      provider.submitCip103Transaction.mockResolvedValue(undefined);

      await expect(adapter.requestTransfer(ctx, session, INTENT)).rejects.toMatchObject({
        code: 'SUBMISSION_OUTCOME_UNKNOWN',
        message: expect.stringMatching(/no response/),
      });
    });

    it('throws when not connected', async () => {
      (adapter as unknown as { currentProvider: unknown }).currentProvider = null;

      await expect(adapter.requestTransfer(ctx, session, INTENT)).rejects.toThrow(
        /Not connected/,
      );
    });

    it('refuses a metadata map it cannot represent as a single memo', async () => {
      await expect(
        adapter.requestTransfer(ctx, session, { ...INTENT, meta: { ref: 'a', note: 'b' } }),
      ).rejects.toThrow(/single "memo" string/);
      expect(provider.connection.prepareTransfer).not.toHaveBeenCalled();
      expect(provider.submitCip103Transaction).not.toHaveBeenCalled();
    });
  });
});

/**
 * The `events` capability, and the hook behind it.
 *
 * Loop's provider has NO subscription surface — no `on`, no `addListener`, in
 * 0.13.2 or 0.13.4. The adapter declared `events` anyway and contained no
 * dispatch of any kind, so the claim was unbacked. It is backed now by
 * `onTransactionUpdate`, the one hook `loop.init()` actually accepts.
 *
 * These drive `dispatch` through the public `on()` surface rather than reaching
 * into the SDK, because what a consumer can observe is the thing under test.
 */
describe('LoopAdapter events', () => {
  /** Reach the private dispatcher the way the SDK hook does. */
  const fire = (adapter: LoopAdapter, payload: unknown): void => {
    const a = adapter as unknown as {
      mapTransactionUpdate: (p: unknown) => unknown;
      dispatch: (e: string, p: unknown) => void;
    };
    a.dispatch('txStatus', a.mapTransactionUpdate(payload));
  };

  it('declares `events` and provides the surface that makes it true', () => {
    const adapter = new LoopAdapter();
    expect(adapter.getCapabilities()).toContain('events');
    expect(typeof adapter.on).toBe('function');
  });

  it('maps a successful update to committed, carrying the ledger update id', () => {
    const adapter = new LoopAdapter();
    const seen: unknown[] = [];
    adapter.on('txStatus', (p) => seen.push(p));

    // The vendor's documented success payload: update_id + update_data
    // (the ledger transaction tree), no `status` field.
    fire(adapter, {
      command_id: 'cmd-1',
      submission_id: 'sub-1',
      update_id: '1220dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
      update_data: { events: ['tree'] },
    });

    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      status: 'committed',
      txId: '1220dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
      commandId: 'cmd-1',
      raw: { events: ['tree'] },
    });
  });

  it('maps a failed update to failed, carrying the wallet error message', () => {
    const adapter = new LoopAdapter();
    const seen: Array<{ status?: string; error?: string }> = [];
    adapter.on('txStatus', (p) => seen.push(p as { status?: string; error?: string }));

    // The vendor's documented failure payload.
    fire(adapter, {
      command_id: 'cmd-2',
      status: 'failed',
      error: { error_message: 'insufficient funds' },
    });

    expect(seen[0]?.status).toBe('failed');
    expect(seen[0]?.error).toBe('insufficient funds');
  });

  it('does not claim committed for an update id that is not a Canton update id', () => {
    const adapter = new LoopAdapter();
    const seen: Array<Record<string, unknown>> = [];
    adapter.on('txStatus', (p) => seen.push(p as Record<string, unknown>));
    fire(adapter, { command_id: 'cmd-9', update_id: '5c8b6fab-44aa-4ad2-b473-32d0b3fced42' });
    expect(seen[0]).toMatchObject({ status: 'submitted', commandId: 'cmd-9' });
    expect(seen[0]).not.toHaveProperty('txId');
    expect(seen[0]).not.toHaveProperty('updateId');
  });

  it('unsubscribes, and a throwing handler cannot break the wallet callback', () => {
    const adapter = new LoopAdapter();
    const seen: unknown[] = [];
    const off = adapter.on('txStatus', () => {
      throw new Error('consumer bug');
    });
    adapter.on('txStatus', (p) => seen.push(p));

    expect(() => fire(adapter, { update_id: 'u' })).not.toThrow();
    expect(seen).toHaveLength(1);

    off();
    fire(adapter, { update_id: 'u2' });
    expect(seen).toHaveLength(2); // second listener still on, first removed
  });
});

it('normalizes long route suffixes without backtracking or matching a near-miss', () => {
  const adapter = new LoopAdapter() as unknown as { isAcsRoute(method: string, resource: string): boolean };
  expect(adapter.isAcsRoute('POST', '/v2/state/active-contracts' + '/'.repeat(100_000))).toBe(true);
  expect(adapter.isAcsRoute('POST', '/'.repeat(100_000) + 'x')).toBe(false);
});
