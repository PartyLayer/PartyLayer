'use client';

import { detectNetworkMismatch } from '@partylayer/core';
import type { TransactionFlowRecord } from './use-transaction-flow';
import { TransactionToast } from './transaction-toast';
import { useOperationLocale } from './operation-messages';
import { useTheme } from './theme';

export interface OperationOutcome {
  /** Authoritative application/registry source. Not a browser success callback. */
  sourceId: string;
  walletId: string;
  partyId: string;
  networkId: string;
  commandId: string;
  updateId: string;
  status: 'pendingReceiverAcceptance' | 'pendingWorkflow' | 'completed' | 'failed';
}

/** A ledger-inclusion result alone is never presented as a completed transfer/swap. */
export function OperationStatus({ transaction, outcome }: { transaction: TransactionFlowRecord | null; outcome?: OperationOutcome | null }) {
  const { operationText, locale, direction } = useOperationLocale();
  const theme = useTheme();
  if (!transaction) return null;
  const bound = transaction.status === 'confirmed' && transaction.commandId && transaction.updateId && typeof outcome?.sourceId === 'string' && outcome.sourceId.trim() &&
    outcome.commandId === transaction.commandId && outcome.updateId === transaction.updateId &&
    outcome.walletId === transaction.walletId && outcome.partyId === transaction.partyId &&
    !detectNetworkMismatch(transaction.networkId, outcome.networkId);
  const message = !bound ? 'unknownOutcome' : outcome.status === 'completed' ? 'completedTransfer'
    : outcome.status === 'failed' ? 'failedTransfer' : outcome.status === 'pendingReceiverAcceptance' ? 'pendingAcceptance' : 'pendingWorkflow';
  const failed = bound && outcome.status === 'failed';
  const completed = bound && outcome.status === 'completed';
  const color = failed ? theme.colors.error : completed ? theme.colors.success : theme.colors.warning;
  const background = failed ? theme.colors.errorBg : completed ? theme.colors.successBg : theme.colors.warningBg;
  const receipt = transaction.receipt && transaction.status === 'confirmed' && transaction.updateId
    ? { ...transaction.receipt, updateId: transaction.updateId } : transaction.receipt;
  return <div lang={locale} dir={direction} style={{ display: 'grid', gap: 10, minWidth: 0, maxWidth: '100%', marginTop: 16, overflowWrap: 'anywhere' }}>
    <TransactionToast status={transaction.status} receipt={receipt} error={transaction.error} style={{ borderRadius: 12, padding: '14px 16px', lineHeight: 1.6 }} />
    {transaction.status === 'confirmed' && <p role={failed ? 'alert' : 'status'} aria-live={failed ? 'assertive' : 'polite'}
      style={{ margin: 0, padding: '14px 16px', borderInlineStart: `3px solid ${color}`, borderRadius: 12, color: theme.colors.text, background, fontFamily: theme.fontFamily, fontSize: 13, lineHeight: 1.6 }}>
      <bdi dir="auto">{operationText(message)}</bdi>
    </p>}
    {transaction.status === 'confirmed' && transaction.updateId && !receipt && <code dir="ltr" style={{ display: 'block', minWidth: 0, fontSize: 11, color: theme.colors.textSecondary, overflowWrap: 'anywhere' }}>{transaction.updateId}</code>}
  </div>;
}
