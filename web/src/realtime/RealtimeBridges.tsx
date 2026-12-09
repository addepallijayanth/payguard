import { useCallback } from 'react';
import { useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { queryKeys } from '@/api/queryKeys';
import type { CaseOpenedEvent, CaseResolvedEvent, PaymentStatusChangedEvent, WsMessage } from '@/api/types';
import { useAuth } from '@/auth/useAuth';
import { formatMoney } from '@/lib/money';
import { isTerminalStatus, paymentStatusMeta } from '@/lib/labels';
import { useStompSubscription } from './hooks';
import { liveFeedStore } from './liveFeedStore';

/**
 * Customers: `/user/queue/payments` carries the caller's own payment updates. Refresh the affected
 * payment and balances, and toast when a payment reaches a final state.
 */
function CustomerBridge() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const onMessage = useCallback(
    (message: WsMessage<PaymentStatusChangedEvent>) => {
      const event = message.data;
      if (!event?.paymentId) return;
      void queryClient.invalidateQueries({ queryKey: queryKeys.payments.detail(event.paymentId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.payments.lists() });
      if (event.status === 'FUNDS_RESERVED' || isTerminalStatus(event.status)) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.accounts.mine() });
      }
      if (isTerminalStatus(event.status) || event.status === 'IN_REVIEW') {
        const amount = formatMoney(event.amountMinor, event.currency);
        const label = paymentStatusMeta(event.status).label.toLowerCase();
        const show = event.status === 'COMPLETED' ? toast.success : event.status === 'IN_REVIEW' ? toast.warning : toast.error;
        show(`Payment of ${amount} ${label}`, {
          id: `payment-${event.paymentId}-${event.status}`,
          description: paymentStatusMeta(event.status).description,
          action: { label: 'View', onClick: () => navigate(`/app/payments/${event.paymentId}`) },
        });
      }
    },
    [queryClient, navigate],
  );

  useStompSubscription<PaymentStatusChangedEvent>('/user/queue/payments', onMessage);
  return null;
}

/**
 * Analysts and admins: `/topic/payments` feeds the session-wide live buffer; `/topic/cases` keeps
 * queues fresh and raises a toast for critical cases anywhere in the app.
 */
function AnalystBridge() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const onPayment = useCallback(
    (message: WsMessage<PaymentStatusChangedEvent>) => {
      liveFeedStore.push(message);
      const paymentId = message.data?.paymentId;
      if (paymentId && queryClient.getQueryState(queryKeys.payments.detail(paymentId))) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.payments.detail(paymentId) });
      }
    },
    [queryClient],
  );

  const onCase = useCallback(
    (message: WsMessage<CaseOpenedEvent | CaseResolvedEvent>) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.cases.lists() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.cases.stats() });
      const data = message.data;
      if (!data?.caseId) return;
      if (message.type === 'CaseResolved') {
        void queryClient.invalidateQueries({ queryKey: queryKeys.cases.detail(data.caseId) });
        void queryClient.invalidateQueries({ queryKey: queryKeys.cases.audit(data.caseId) });
        return;
      }
      if (message.type === 'CaseOpened' && 'priority' in data && data.priority === 'CRITICAL') {
        toast.error('Critical case opened', {
          id: `case-${data.caseId}`,
          description: 'SLA: 15 minutes. Review it now.',
          action: { label: 'Open case', onClick: () => navigate(`/analyst/cases/${data.caseId}`) },
        });
      }
    },
    [queryClient, navigate],
  );

  useStompSubscription<PaymentStatusChangedEvent>('/topic/payments', onPayment);
  useStompSubscription<CaseOpenedEvent | CaseResolvedEvent>('/topic/cases', onCase);
  return null;
}

export function RealtimeBridges() {
  const { hasRole, hasAnyRole } = useAuth();
  return (
    <>
      {hasRole('CUSTOMER') ? <CustomerBridge /> : null}
      {hasAnyRole(['ANALYST', 'ADMIN']) ? <AnalystBridge /> : null}
    </>
  );
}
