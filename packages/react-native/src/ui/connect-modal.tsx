/**
 * ConnectModal: the whole connect flow in one component.
 *
 * Open, list the wallets, show loading, show a failure with a retry, and dismiss on
 * success. Client and theme are optional, so under `PartyLayerProvider` and `ThemeProvider`
 * this is `<ConnectModal visible={open} onClose={close} />` with nothing threaded through.
 *
 * A bottom sheet rather than a full screen: it is the idiomatic shape for a short chooser
 * on iOS and Android alike, it keeps the app visible behind the scrim so it reads as
 * dismissible, and it needs only a bottom inset, where a full screen sheet would also need
 * a correct top inset.
 *
 * No QR view: the web modal has one so a desktop user can scan with a phone, and on a phone
 * there is nothing to scan. Selecting a wallet calls `client.connect` with that wallet id,
 * and the registered adapter decides how it reaches its wallet.
 *
 * Every primitive here is part of react-native, so this adds no dependency. That is also
 * why safe area handling is an `insets` prop rather than a dependency: the core
 * `SafeAreaView` is deprecated and slated for removal, and react-native-safe-area-context
 * would be a new peer. An app that already has real insets passes them and is exact on any
 * device; an app that does not gets a conservative platform default.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  Text,
  View,
} from 'react-native';
import type { PartyLayerClient } from '../client';
import type { WalletInfo } from '@partylayer/core';
import type { ReactNativeTheme } from '../theme';
import { useResolvedTheme } from '../theme-context';
import { useResolvedClient } from '../party-layer-context';
import { useConnect } from '../use-connect';
import { useWallets } from '../use-wallets';
import { walletIconInfo } from '../icons';
import { WalletIcon } from './wallet-icon';
import { CloseIcon, ErrorIcon, Spinner } from './chrome-icons';
import { defaultMessages, errorMessage, format, type ReactNativeMessages } from './messages';
import type { RNAsyncStorage } from '../types';

/** Same key as the web picker, so one app's two front ends agree on the last wallet. */
const LAST_WALLET_KEY = 'partylayer:last-wallet:v1';
const normalizeId = (id: string) => id.replace(/^cip0103:/, '').toLowerCase();

/** Safe area insets. Pass real values from your safe area source when you have them. */
export interface ConnectModalInsets {
  top?: number;
  bottom?: number;
}

/**
 * Conservative defaults for an app that supplies no insets: enough bottom padding to clear
 * the iOS home indicator on a notched device, and a smaller gap on Android.
 */
const DEFAULT_BOTTOM_INSET = Platform.OS === 'ios' ? 24 : 16;

/**
 * Whether the OS "reduce motion" setting is on, kept live.
 *
 * Used to drop the sheet's slide animation, which is a vestibular trigger.
 */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (mounted) setReduced(enabled);
      })
      .catch(() => {
        // Unavailable on this platform: keep animations, which is the safe default.
      });
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (enabled) => {
      if (mounted) setReduced(enabled);
    });
    return () => {
      mounted = false;
      subscription?.remove?.();
    };
  }, []);

  return reduced;
}

export interface ConnectModalProps {
  /** Omit to use the client from `PartyLayerProvider`. */
  client?: PartyLayerClient;
  /** Omit to use the theme from `ThemeProvider`, or the default theme. */
  theme?: ReactNativeTheme;
  visible: boolean;
  onClose: () => void;
  /** Safe area insets. Only `bottom` affects a bottom sheet. */
  insets?: ConnectModalInsets;
  /** Translated chrome strings; any key left out stays English. */
  messages?: Partial<ReactNativeMessages>;
  /**
   * Optional storage (pass AsyncStorage) to list the last connected wallet first,
   * marked "Last used". Only the wallet id is stored.
   */
  lastWalletStorage?: Pick<RNAsyncStorage, 'getItem' | 'setItem'>;
  testID?: string;
}

export function ConnectModal({
  client: explicitClient,
  theme: explicitTheme,
  visible,
  onClose,
  insets,
  messages,
  lastWalletStorage,
  testID,
}: ConnectModalProps) {
  const client = useResolvedClient(explicitClient);
  const theme = useResolvedTheme(explicitTheme);
  const m = useMemo(() => ({ ...defaultMessages, ...messages }), [messages]);
  const [lastId, setLastId] = useState<string | null>(null);
  // Read the last wallet when the sheet opens; a storage failure just means no hoist.
  useEffect(() => {
    if (!visible || !lastWalletStorage) return;
    let live = true;
    lastWalletStorage.getItem(LAST_WALLET_KEY).then((raw) => {
      const id = raw ? (JSON.parse(raw) as { walletId?: unknown }).walletId : null;
      if (live) setLastId(typeof id === 'string' ? normalizeId(id) : null);
    }).catch(() => {});
    return () => { live = false; };
  }, [visible, lastWalletStorage]);
  const { wallets, isLoading, isError, error, refetch } = useWallets(client);
  const { connect } = useConnect(client);
  const [connecting, setConnecting] = useState<WalletInfo | null>(null);
  const [connectError, setConnectError] = useState<Error | null>(null);
  const reducedMotion = useReducedMotion();
  // The running attempt. Closing the sheet, Cancel, unmount, a client swap or a new
  // attempt aborts it, so the wallet is told and a late approval changes nothing here.
  const attemptRef = useRef<AbortController | null>(null);
  const cancelAttempt = useCallback(() => {
    attemptRef.current?.abort();
    attemptRef.current = null;
  }, []);

  // Reopening after a failure should start on the list, not on the previous error.
  useEffect(() => {
    if (!visible) {
      cancelAttempt();
      setConnecting(null);
      setConnectError(null);
    }
  }, [visible, cancelAttempt]);

  // A client swap or unmount ends the attempt that belonged to it.
  useEffect(() => cancelAttempt, [client, cancelAttempt]);

  const startConnect = useCallback(
    (wallet: WalletInfo) => {
      cancelAttempt();
      const controller = new AbortController();
      attemptRef.current = controller;
      const current = () => attemptRef.current === controller && !controller.signal.aborted;
      setConnectError(null);
      setConnecting(wallet);
      connect({ walletId: String(wallet.walletId), signal: controller.signal } as never)
        .then(() => {
          if (!current()) return;
          attemptRef.current = null;
          setConnecting(null);
          lastWalletStorage?.setItem(LAST_WALLET_KEY, JSON.stringify({ walletId: String(wallet.walletId) })).catch(() => {});
          onClose(); // Connected: dismiss; the button reflects the session.
        })
        .catch((err: unknown) => {
          if (!current()) return;
          attemptRef.current = null;
          // Keep `connecting` set so retry knows which wallet to reopen; the error branch
          // below takes priority over the connecting branch.
          setConnectError(err instanceof Error ? err : new Error(String(err)));
        });
    },
    [connect, onClose, cancelAttempt, lastWalletStorage],
  );

  // A bottom sheet: top corners only, so it reads as attached to the screen edge.
  const panel = {
    backgroundColor: theme.colors.background,
    borderTopLeftRadius: theme.borderRadius + 10,
    borderTopRightRadius: theme.borderRadius + 10,
    padding: 20,
    paddingTop: 8,
    paddingBottom: 20 + (insets?.bottom ?? DEFAULT_BOTTOM_INSET),
    minHeight: 240,
  };
  const textStyle = { color: theme.colors.text, fontFamily: theme.fontFamily };
  const mutedStyle = { color: theme.colors.textSecondary, fontFamily: theme.fontFamily };

  const badge = (kind: string, id: string, label: string, color: string, background: string, border: string) => (
    <View
      testID={`${kind}-${id}`}
      style={{ marginLeft: 6, paddingHorizontal: 6, paddingVertical: 2, borderRadius: Math.max(2, theme.borderRadius - 4),
        borderWidth: 1, borderColor: border, backgroundColor: background }}
    >
      <Text style={{ color, fontSize: 10, fontWeight: '600', fontFamily: theme.fontFamily }}>{label}</Text>
    </View>
  );

  let body;
  let liveMessage: string | undefined;
  if (connectError) {
    // Per-code copy: the adapter's own message is English and often meant for a developer.
    const cancelled = (connectError as { code?: unknown }).code === 'USER_REJECTED';
    const title = cancelled ? m.requestCancelled : m.connectionFailed;
    const detail = errorMessage(m, connectError);
    liveMessage = `${title}. ${detail}`;
    body = (
      <View testID="state-error" style={{ alignItems: 'center', paddingVertical: 24 }}>
        <ErrorIcon color={cancelled ? theme.colors.textSecondary : theme.colors.error} />
        <Text accessibilityRole="header" style={[textStyle, { marginTop: 12, fontWeight: '600' }]}>{title}</Text>
        <Text style={[mutedStyle, { marginTop: 4, textAlign: 'center' }]}>{detail}</Text>
        <Pressable
          testID="retry"
          accessibilityRole="button"
          accessibilityLabel={m.tryAgain}
          onPress={() => {
            if (connecting) startConnect(connecting);
          }}
          style={({ pressed }: { pressed: boolean }) => ({
            marginTop: 20,
            paddingVertical: 10,
            paddingHorizontal: 20,
            borderRadius: theme.borderRadius,
            backgroundColor: pressed ? theme.colors.pressed : theme.colors.primary,
          })}
        >
          <Text style={{ color: theme.colors.primaryForeground, fontFamily: theme.fontFamily }}>{m.tryAgain}</Text>
        </Pressable>
      </View>
    );
  } else if (connecting) {
    liveMessage = format(m, 'connectingTo', { wallet: connecting.name });
    body = (
      <View testID="state-connecting" style={{ alignItems: 'center', paddingVertical: 24 }}>
        <Spinner color={theme.colors.primary} size="large" />
        <Text style={[textStyle, { marginTop: 16 }]}>{liveMessage}</Text>
        {/* Says what is happening, without claiming an app switch that the adapter may
            never perform. How a wallet is reached is the adapter's business. */}
        <Text style={[mutedStyle, { marginTop: 4, textAlign: 'center' }]}>
          {m.waitingForWallet}
        </Text>
        <Pressable
          testID="cancel"
          accessibilityRole="button"
          accessibilityLabel={m.cancel}
          onPress={() => {
            cancelAttempt();
            setConnecting(null);
          }}
          style={{ marginTop: 20, padding: 10 }}
        >
          <Text style={{ color: theme.colors.primary, fontFamily: theme.fontFamily }}>{m.cancel}</Text>
        </Pressable>
      </View>
    );
  } else if (isError) {
    liveMessage = m.walletListFailed;
    body = (
      <View testID="state-list-error" style={{ alignItems: 'center', paddingVertical: 24 }}>
        <Text style={[textStyle, { fontWeight: '600' }]}>{m.walletListFailed}</Text>
        <Text style={[mutedStyle, { marginTop: 4, textAlign: 'center' }]}>{error ? m.walletListFailedBody : ''}</Text>
        <Pressable
          testID="reload"
          accessibilityRole="button"
          accessibilityLabel={m.tryAgain}
          onPress={() => refetch()}
          style={{ marginTop: 20, padding: 10 }}
        >
          <Text style={{ color: theme.colors.primary, fontFamily: theme.fontFamily }}>{m.tryAgain}</Text>
        </Pressable>
      </View>
    );
  } else if (isLoading) {
    liveMessage = m.loadingWallets;
    body = (
      <View testID="state-loading" style={{ alignItems: 'center', paddingVertical: 32 }}>
        <Spinner color={theme.colors.primary} size="large" />
      </View>
    );
  } else if ((wallets ?? []).length === 0) {
    // Nothing to offer on this network (no wallet supports it, or the app
    // registered no wallet transport). Say so, instead of a blank sheet.
    liveMessage = m.noWallets;
    body = (
      <View testID="state-empty" style={{ alignItems: 'center', paddingVertical: 24 }}>
        <Text style={[textStyle, { fontWeight: '600' }]}>{m.noWallets}</Text>
        <Text style={[mutedStyle, { marginTop: 4, textAlign: 'center' }]}>{m.noWalletsBody}</Text>
        <Pressable
          testID="reload"
          accessibilityRole="button"
          accessibilityLabel={m.tryAgain}
          onPress={() => refetch()}
          style={{ marginTop: 20, padding: 10 }}
        >
          <Text style={{ color: theme.colors.primary, fontFamily: theme.fontFamily }}>{m.tryAgain}</Text>
        </Pressable>
      </View>
    );
  } else {
    const all = wallets ?? [];
    const last = lastId ? all.find((w) => normalizeId(String(w.walletId)) === lastId) : undefined;
    const hoisted = last ? [last, ...all.filter((w) => w !== last)] : all;
    body = (
      <FlatList
        testID="wallet-list"
        data={hoisted}
        keyExtractor={(item) => String((item as WalletInfo).walletId)}
        renderItem={({ item }) => {
          const wallet = item as WalletInfo;
          const icon = walletIconInfo(wallet);
          // A registry entry marked beta (in either channel) carries metadata.beta = 'true'.
          const beta = wallet.metadata?.beta === 'true';
          const native = (wallet as { cip0103?: { native?: boolean } }).cip0103?.native === true;
          const isLast = wallet === last;
          const badges = [native && 'CIP-0103', beta && m.beta, isLast && m.lastUsed].filter(Boolean) as string[];
          return (
            <Pressable
              testID={`wallet-row-${String(wallet.walletId)}`}
              accessibilityRole="button"
              accessibilityLabel={[format(m, 'connectTo', { wallet: wallet.name }), ...badges].join(', ')}
              onPress={() => startConnect(wallet)}
              style={({ pressed }: { pressed: boolean }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                paddingVertical: 12,
                paddingHorizontal: 8,
                borderRadius: theme.borderRadius,
                backgroundColor: pressed ? theme.colors.surface : 'transparent',
              })}
            >
              <WalletIcon url={icon.url} format={icon.format} size={36} theme={theme} testID={`icon-${String(wallet.walletId)}`} />
              <Text style={[textStyle, { marginLeft: 12, fontSize: 16, flexShrink: 1 }]} numberOfLines={1}>{wallet.name}</Text>
              {native && badge('cip-badge', String(wallet.walletId), 'CIP-0103', '#FFFFFF', '#4F46E5', '#4F46E5')}
              {beta && badge('beta-badge', String(wallet.walletId), m.beta, theme.colors.warning, theme.colors.warningBg, theme.colors.warning)}
              {isLast && badge('last-badge', String(wallet.walletId), m.lastUsed, theme.colors.textSecondary, theme.colors.surface, theme.colors.border)}
            </Pressable>
          );
        }}
      />
    );
  }

  return (
    <Modal
      testID={testID ?? 'wallet-modal'}
      visible={visible}
      transparent
      // Reduce motion is a vestibular accessibility setting, so drop the slide when it is on.
      animationType={reducedMotion ? 'none' : 'slide'}
      onRequestClose={onClose}
      statusBarTranslucent
    >
      {/* The scrim is a plain View so it fills the screen and carries the overlay colour;
          the keyboard avoider wraps only the sheet, which is what has to move. */}
      <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: theme.overlay }}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <View
            style={panel}
            // Traps the screen reader inside the sheet, so the content behind the scrim is
            // not reachable while the sheet is open.
            accessibilityViewIsModal
            accessibilityRole="none"
          >
            {/* Decorative grab handle; not announced. */}
            <View
              importantForAccessibility="no"
              accessibilityElementsHidden
              style={{ alignSelf: 'center', width: 36, height: 4, borderRadius: 2, marginBottom: 12, backgroundColor: theme.colors.border }}
            />
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
              <Text
                accessibilityRole="header"
                style={[textStyle, { fontSize: 18, fontWeight: '600' }]}
              >
                {m.connectWallet}
              </Text>
              <Pressable testID="close" onPress={onClose} accessibilityRole="button" accessibilityLabel={m.close}>
                <CloseIcon color={theme.colors.textSecondary} />
              </Pressable>
            </View>
            {/* Announces a state change (loading, connecting, failure) to a screen reader
                rather than leaving it silent while the visuals change. */}
            <View
              accessibilityLiveRegion="polite"
              accessibilityLabel={liveMessage}
              testID="connect-modal-status"
            >
              {body}
            </View>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}
