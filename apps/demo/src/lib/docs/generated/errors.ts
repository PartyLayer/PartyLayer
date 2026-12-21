/**
 * <ErrorCodes />: every stable error code, read from the `ErrorCode` union
 * and the error classes in packages/core/src/errors.ts at build time.
 *
 * The codes and class names come from the source. What each code means is
 * written here, for readers; the build fails when a code is added to the union
 * without a meaning below, or a meaning names a code that no longer exists.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { RootContent } from 'mdast';
import ts from 'typescript';
import { type Attributes, REPO_ROOT, code, table, text } from './mdast';

const MEANING: Record<string, string> = {
  WALLET_NOT_FOUND: 'No wallet with this id is in the catalog for the current network and channel.',
  ADAPTER_NOT_REGISTERED: 'The wallet is a known registry entry, but the official provider SDK it connects through was not registered with the client.',
  WALLET_NOT_INSTALLED: 'The wallet is not installed or not detected on this page.',
  USER_REJECTED: 'The user declined the request in the wallet.',
  WALLET_REFUSED: 'The wallet refused the request for a reason of its own, without asking the user. The wallet\'s message is kept in `details.originalMessage`.',
  POPUP_BLOCKED: 'The browser blocked the wallet\'s approval window. Retry from a new click.',
  ORIGIN_NOT_ALLOWED: 'The wallet does not allow this website\'s origin.',
  SESSION_EXPIRED: 'The wallet session ended. Connect again.',
  CAPABILITY_NOT_SUPPORTED: 'The connected wallet does not support this operation. Check its capabilities first.',
  TRANSPORT_ERROR: 'The wallet could not be reached, or the connection to it failed.',
  REGISTRY_FETCH_FAILED: 'The wallet registry could not be fetched.',
  REGISTRY_VERIFICATION_FAILED: 'A signed registry did not match the trust keys you configured.',
  REGISTRY_SIGNATURE_MISSING: 'A client that requires a registry signature found none at the registry.',
  REGISTRY_SCHEMA_INVALID: 'The registry document does not match the registry schema.',
  INTERNAL_ERROR: 'An unexpected error inside PartyLayer. Please report it.',
  NETWORK_MISMATCH: 'The wallet is on a different Canton network than the app.',
  TIMEOUT: 'The wallet did not answer in time.',
  INSUFFICIENT_TRAFFIC: 'The submission was rejected because the member\'s traffic allowance on the synchronizer is used up. Top up traffic to continue.',
  SYNCHRONIZER_ERROR: 'A synchronizer-level problem, for example disclosed contracts that do not share one synchronizer, or a synchronizer that is unavailable.',
  SUBMISSION_OUTCOME_UNKNOWN: 'The transaction reached the wallet but its outcome is unknown; it may still commit. Never resubmit; confirm on the ledger.',
  TRANSACTION_REJECTED: 'The wallet or the ledger definitively rejected the transaction. It did not commit.',
  INVALID_REQUEST: 'The request was invalid (for example a transfer amount given as a number) and was refused before anything reached a wallet. Nothing can commit.',
  RATE_LIMITED: 'The wallet\'s ledger proxy refused a read because it received too many requests. Nothing was read or written; read again after a pause instead of polling.',
};

const ERRORS_FILE = 'packages/core/src/errors.ts';

export function errorCodes(_attributes: Attributes): RootContent {
  const source = ts.createSourceFile(ERRORS_FILE, readFileSync(path.join(REPO_ROOT, ERRORS_FILE), 'utf8'), ts.ScriptTarget.Latest, true);
  const codes: string[] = [];
  const classOf = new Map<string, string>();
  for (const statement of source.statements) {
    if (ts.isTypeAliasDeclaration(statement) && statement.name.text === 'ErrorCode' && ts.isUnionTypeNode(statement.type)) {
      for (const member of statement.type.types) {
        if (ts.isLiteralTypeNode(member) && ts.isStringLiteral(member.literal)) codes.push(member.literal.text);
      }
    }
    if (ts.isClassDeclaration(statement) && statement.name) {
      const name = statement.name.text;
      const visit = (node: ts.Node): void => {
        if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.SuperKeyword) {
          for (const arg of node.arguments) if (ts.isStringLiteral(arg) && /^[A-Z_]+$/.test(arg.text)) classOf.set(arg.text, name);
        }
        ts.forEachChild(node, visit);
      };
      visit(statement);
    }
  }
  if (!codes.length) throw new Error(`<ErrorCodes>: no ErrorCode union in ${ERRORS_FILE}`);
  const missing = codes.filter((c) => !(c in MEANING));
  const stale = Object.keys(MEANING).filter((c) => !codes.includes(c));
  if (missing.length || stale.length) {
    throw new Error(`<ErrorCodes>: describe every ErrorCode in apps/demo/src/lib/docs/generated/errors.ts (missing: ${missing.join(', ') || 'none'}; no longer in ${ERRORS_FILE}: ${stale.join(', ') || 'none'})`);
  }
  return table(['Code', 'Error class', 'What it means'], codes.map((c) => [
    [code(c)],
    classOf.has(c) ? [code(classOf.get(c)!)] : [text('none')],
    MEANING[c].split(/(`[^`]+`)/).map((part) => (part.startsWith('`') ? code(part.slice(1, -1)) : text(part))).filter((n) => !('value' in n) || n.value),
  ]));
}
