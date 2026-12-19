import { useTranslation } from 'react-i18next'
export function usePlanLabels() {
  const { t } = useTranslation()
  const labels: Record<string, string> = {
    active: t('wooPlan.active', 'Active'),
    waiting: t('wooPlan.waiting', 'Waiting'),
    paused: t('wooPlan.paused', 'Paused'),
    completed: t('wooPlan.done', 'Completed'),
    cancelled: t('wooPlan.cancelled', 'Cancelled'),
    daily: t('wooPlan.daily', 'Daily'),
    weekdays: t('wooPlan.weekdays', 'Weekdays'),
    weekly: t('wooPlan.weekly', 'Weekly'),
    monthly: t('wooPlan.monthly', 'Monthly'),
    created: t('wooPlan.created', 'Created'),
    updated: t('wooPlan.updated', 'Updated'),
    pause: t('wooPlan.paused', 'Paused'),
    cancel: t('wooPlan.cancelled', 'Cancelled'),
    complete: t('wooPlan.done', 'Completed'),
    resume: t('wooPlan.resume', 'Resume'),
    snooze: t('wooPlan.later', 'In 1 hour'),
    retry: t('woo.retry', 'Retry'),
    delivered: t('wooPlan.sent', 'Delivered'),
    advance: t('wooPlan.sent', 'Delivered'),
    progress: t('wooPlan.updated', 'Updated'),
    reviewed: t('wooPlan.checked', 'Reviewed'),
    inquiry: t('wooPlan.asked', 'Asked for progress')
  }
  return labels
}
