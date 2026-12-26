import { describe, expect, it } from 'vitest';
import {
  WALLETCONNECT_SETUP_DOCS_URL,
  WALLETCONNECT_SETUP_URL,
  WalletConnectSetupError,
  getWalletConnectOptionSetup,
  getWalletConnectSetup,
} from './walletconnect-setup';

describe('getWalletConnectSetup', () => {
  it('reports not-configured when the option or its id is absent', () => {
    for (const config of [undefined, null, {}, { projectId: undefined }]) {
      const setup = getWalletConnectSetup(config);
      expect(setup).toMatchObject({ status: 'needs-setup', issue: 'not-configured', setupUrl: WALLETCONNECT_SETUP_URL });
    }
  });

  it('reports an empty id, which is usually an unset environment variable', () => {
    for (const projectId of ['', '   ', '\n\t', 42]) {
      expect(getWalletConnectSetup({ projectId })).toMatchObject({ status: 'needs-setup', issue: 'empty-project-id' });
    }
  });

  it.each([
    'YOUR_PROJECT_ID', 'your-project-id', 'your_walletconnect_project_id', 'your-walletconnect-project-id',
    'YOUR_REOWN_PROJECT_ID', 'project-id', 'PROJECT_ID', '<project-id>', '{{PROJECT_ID}}', '${PROJECT_ID}',
    'replace-me', 'changeme', 'xxxx', 'undefined', 'null', '00000000000000000000000000000000',
  ])('reports the placeholder %j', (projectId) => {
    const setup = getWalletConnectSetup({ projectId });
    expect(setup).toMatchObject({ status: 'needs-setup', issue: 'placeholder-project-id' });
    if (setup.status === 'needs-setup') expect(setup.message).toContain(projectId);
  });

  it('accepts a real id and trims it', () => {
    expect(getWalletConnectSetup({ projectId: ' 0123456789abcdef0123456789abcdef ' }))
      .toEqual({ status: 'ready', projectId: '0123456789abcdef0123456789abcdef' });
    // Short ids that are not example text are left to the relay to judge.
    expect(getWalletConnectSetup({ projectId: 'p' })).toEqual({ status: 'ready', projectId: 'p' });
  });

  it('tells the developer exactly how to enable WalletConnect', () => {
    const setup = getWalletConnectSetup(undefined);
    if (setup.status !== 'needs-setup') throw new Error('expected needs-setup');
    expect(setup.message).toContain('https://dashboard.reown.com');
    expect(setup.message).toContain('walletConnect: walletConnect({ projectId })');
    expect(setup.message).toMatch(/allowed domains/);
  });
});

describe('getWalletConnectOptionSetup', () => {
  const projectId = '0123456789abcdef0123456789abcdef';

  it('is ready when the option came from the WalletConnect package', () => {
    expect(getWalletConnectOptionSetup({ projectId, createAdapter: () => ({}) })).toEqual({ status: 'ready', projectId });
  });

  it('reports a plain { projectId } object as not installed and names the package', () => {
    const setup = getWalletConnectOptionSetup({ projectId });
    expect(setup).toMatchObject({ status: 'needs-setup', issue: 'not-installed', setupUrl: WALLETCONNECT_SETUP_DOCS_URL });
    if (setup.status !== 'needs-setup') throw new Error('expected needs-setup');
    expect(setup.message).toContain('Install @partylayer/adapter-walletconnect');
  });

  it('reports a bad project id first', () => {
    expect(getWalletConnectOptionSetup(undefined)).toMatchObject({ issue: 'not-configured' });
    expect(getWalletConnectOptionSetup({ projectId: 'YOUR_PROJECT_ID' })).toMatchObject({ issue: 'placeholder-project-id' });
  });
});

describe('WalletConnectSetupError', () => {
  it('carries the typed issue and setup link', () => {
    const setup = getWalletConnectSetup({ projectId: 'YOUR_PROJECT_ID' });
    if (setup.status !== 'needs-setup') throw new Error('expected needs-setup');
    const error = new WalletConnectSetupError(setup);
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('WalletConnectSetupError');
    expect(error.issue).toBe('placeholder-project-id');
    expect(error.setupUrl).toBe(WALLETCONNECT_SETUP_URL);
    expect(error.message).toBe(setup.message);
  });
});
