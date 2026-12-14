/**
 * ConnectButton: a Pressable reflecting the connect state.
 *
 * Disconnected shows the label and opens the wallet list on press. Connecting shows a
 * spinner. Connected shows the party identity with the wallet's real logo; pressing it
 * opens an account sheet (identity, network, Copy party ID, Disconnect). Disconnecting
 * is never a single tap. Mirrors the web connect button's behavior, not its markup.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, Text, View } from 'react-native';
import { formatPartyId } from '@partylayer/core';
import type { PartyLayerClient } from '../client';

import type { ReactNativeTheme } from '../theme';
import { useResolvedTheme } from '../theme-context';
import { useResolvedClient } from '../party-layer-context';
import { useConnect } from '../use-connect';
import { useWallets } from '../use-wallets';
import { WalletIcon } from './wallet-icon';
import { Spinner } from './chrome-icons';
import { WalletList } from './wallet-list';
import { useReducedMotion, type ConnectModalInsets } from './connect-modal';
import { defaultMessages, format, networkName, type ReactNativeMessages } from './messages';
import type { RNAsyncStorage } from '../types';

/** Shorten a party id for display: keep the head and tail. Kept for compatibility; the button uses `formatPartyId`. */
export function truncateParty(partyId: string): string {
  if (partyId.length <= 18) return partyId;
  return `${partyId.slice(0, 10)}...${partyId.slice(-6)}`;
}

export interface ConnectButtonProps {
  /** Omit to use the client from `PartyLayerProvider`. */
  client?: PartyLayerClient;
  /** Omit to use the theme from `ThemeProvider`, or the default theme. */
  theme?: ReactNativeTheme;
  /** The disconnected label. Defaults to "Connect Wallet". */
  label?: string;
  /**
   * Called with the full party id when the user picks "Copy party ID" in the
   * account sheet. React Native has no built-in clipboard, so the app supplies
   * one (for example `expo-clipboard`'s `setStringAsync`). Without it the sheet
   * shows no copy action.
   */
  onCopy?: (partyId: string) => void | Promise<void>;
  /** Translated chrome strings; any key left out stays English. */
  messages?: Partial<ReactNativeMessages>;
  /** Safe area insets for the sheets. Only `bottom` is used. */
  insets?: ConnectModalInsets;
  /** Optional storage (e.g. AsyncStorage) so the wallet list offers the last wallet first. */
  lastWalletStorage?: Pick<RNAsyncStorage, 'getItem' | 'setItem'>;
  testID?: string;
}

export function ConnectButton({
  client: explicitClient,
  theme: explicitTheme,
  label,
  onCopy,
  messages,
  insets,
  lastWalletStorage,
  testID,
}: ConnectButtonProps = {}) {
  const client = useResolvedClient(explicitClient);
  const theme = useResolvedTheme(explicitTheme);
  const m = useMemo(() => ({ ...defaultMessages, ...messages }), [messages]);
  const { session, status, disconnect } = useConnect(client);
  const { walletIcons } = useWallets(client);
  const [open, setOpen] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [copied, setCopied] = useState(false);
  const reducedMotion = useReducedMotion();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  // A new or ended session closes the sheet.
  const partyId = session ? String(session.partyId) : '';
  useEffect(() => { setSheet(false); setCopied(false); }, [partyId]);

  const text = (color: string | undefined, extra?: Record<string, unknown>) => ({ color, fontFamily: theme.fontFamily, ...extra });
  const base = {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    minHeight: 44,
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: theme.borderRadius,
  };

  let content;
  let onPress: () => void;
  let a11y: string;
  const party = formatPartyId(partyId);
  const net = session?.network ? networkName(m, String(session.network)) : '';
  const icon = session ? walletIcons.find((w) => w.walletId === String(session.walletId)) : undefined;

  if (session) {
    onPress = () => setSheet(true);
    a11y = format(m, net ? 'accountA11yNetwork' : 'accountA11y', { hint: party.hint || party.short, tail: party.tailSpoken, network: net });
    content = (
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <WalletIcon url={icon?.url} format={icon?.format ?? 'unknown'} size={20} theme={theme} testID={`${testID ?? 'connect'}-icon`} />
        <Text style={text(theme.colors.primaryForeground, { marginLeft: 8 })} numberOfLines={1}>{party.short}</Text>
      </View>
    );
  } else if (status === 'connecting') {
    onPress = () => {};
    a11y = m.connecting;
    content = (
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Spinner color={theme.colors.primaryForeground ?? theme.colors.text} />
        <Text style={text(theme.colors.primaryForeground, { marginLeft: 8 })}>{m.connecting}</Text>
      </View>
    );
  } else {
    onPress = () => setOpen(true);
    a11y = label ?? m.connectWallet;
    content = <Text style={text(theme.colors.primaryForeground, { fontWeight: '600' })}>{label ?? m.connectWallet}</Text>;
  }

  const close = () => setSheet(false);
  const row = (id: string, labelText: string, action: () => void, color: string) => (
    <Pressable
      testID={id}
      accessibilityRole="button"
      accessibilityLabel={labelText}
      onPress={action}
      style={({ pressed }: { pressed: boolean }) => ({
        minHeight: 48,
        justifyContent: 'center',
        paddingHorizontal: 16,
        borderRadius: theme.borderRadius,
        backgroundColor: pressed ? theme.colors.surface : 'transparent',
      })}
    >
      <Text style={text(color, { fontSize: 16, fontWeight: '500' })}>{labelText}</Text>
    </Pressable>
  );

  return (
    <View>
      <Pressable
        testID={testID ?? 'connect-button'}
        accessibilityRole="button"
        accessibilityLabel={a11y}
        onPress={onPress}
        disabled={status === 'connecting'}
        style={({ pressed }: { pressed: boolean }) => ({
          ...base,
          // The pressed color is the RN-adapted hover state from the theme bridge.
          backgroundColor: pressed ? theme.colors.pressed : theme.colors.primary,
        })}
      >
        {content}
      </Pressable>
      <WalletList client={client} theme={theme} visible={open} onClose={() => setOpen(false)}
        insets={insets} messages={messages} lastWalletStorage={lastWalletStorage} />
      {session && (
        <Modal
          testID="account-sheet"
          visible={sheet}
          transparent
          animationType={reducedMotion ? 'none' : 'slide'}
          onRequestClose={close}
          statusBarTranslucent
        >
          <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: theme.overlay }}>
            <View
              accessibilityViewIsModal
              style={{
                backgroundColor: theme.colors.background,
                borderTopLeftRadius: theme.borderRadius + 10,
                borderTopRightRadius: theme.borderRadius + 10,
                paddingHorizontal: 16,
                paddingBottom: 16 + (insets?.bottom ?? 16),
              }}
            >
              {/* Decorative grab handle; not announced. */}
              <View
                importantForAccessibility="no"
                accessibilityElementsHidden
                style={{ alignSelf: 'center', width: 36, height: 4, borderRadius: 2, marginTop: 8, marginBottom: 12, backgroundColor: theme.colors.border }}
              />
              <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 12 }}>
                <WalletIcon url={icon?.url} format={icon?.format ?? 'unknown'} size={40} theme={theme} testID="account-sheet-icon" />
                <View style={{ marginLeft: 12, flexShrink: 1 }} accessible accessibilityLabel={a11y}>
                  <Text accessibilityRole="header" style={text(theme.colors.text, { fontSize: 17, fontWeight: '600' })} numberOfLines={1}>
                    {party.short}
                  </Text>
                  {!!net && (
                    <View style={{ alignSelf: 'flex-start', marginTop: 4, paddingHorizontal: 8, paddingVertical: 2,
                      borderRadius: Math.max(2, theme.borderRadius - 4), backgroundColor: theme.colors.surface }}>
                      <Text testID="account-network" style={text(theme.colors.textSecondary, { fontSize: 12, fontWeight: '600' })}>{net}</Text>
                    </View>
                  )}
                </View>
              </View>
              <View accessibilityLiveRegion="polite">
                {onCopy && row('copy-party-id', copied ? m.partyIdCopied : m.copyPartyId, () => {
                  new Promise<void>((resolve) => resolve(onCopy(partyId))).then(() => {
                    setCopied(true);
                    if (timer.current) clearTimeout(timer.current);
                    timer.current = setTimeout(() => setCopied(false), 1500);
                  }, () => {});
                }, copied ? theme.colors.success : theme.colors.text)}
              </View>
              {row('disconnect', m.disconnect, () => {
                close();
                // A wallet whose revoke fails must not raise an unhandled rejection; the
                // hook's `error` carries the failure.
                disconnect().catch(() => {});
              }, theme.colors.error)}
              {row('account-cancel', m.cancel, close, theme.colors.textSecondary)}
            </View>
          </View>
        </Modal>
      )}
    </View>
  );
}
