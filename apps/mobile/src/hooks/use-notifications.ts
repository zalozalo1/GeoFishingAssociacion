import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from '@tanstack/react-query';

import {
  getNotificationPage,
  getNotificationUnreadCount,
  markAllNotificationsRead,
  markNotificationRead,
  type NotificationPage,
} from '@/services/notifications-api';

export const notificationKeys = {
  all: ['notifications'] as const,
  list: ['notifications', 'list'] as const,
  unread: ['notifications', 'unread'] as const,
};

export function invalidateNotifications(client: QueryClient): void {
  void client.invalidateQueries({ queryKey: notificationKeys.all });
}

export function useNotificationsQuery(enabled = true) {
  return useInfiniteQuery({
    queryKey: notificationKeys.list,
    queryFn: ({ pageParam, signal }) => getNotificationPage(pageParam, 20, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled,
    staleTime: 15_000,
  });
}

export function useNotificationUnreadCountQuery(enabled = true) {
  return useQuery({
    queryKey: notificationKeys.unread,
    queryFn: ({ signal }) => getNotificationUnreadCount(signal),
    enabled,
    staleTime: 15_000,
    refetchInterval: 30_000,
  });
}

function patchRead(client: QueryClient, id: number, readAt: string): void {
  const current = client.getQueryData<InfiniteData<NotificationPage>>(notificationKeys.list);
  const changed = Boolean(current?.pages.some((page) => (
    page.items.some((item) => item.id === id && !item.readAt)
  )));
  if (!changed) return;
  client.setQueryData<InfiniteData<NotificationPage>>(notificationKeys.list, (data) => (
    data ? {
      ...data,
      pages: data.pages.map((page) => ({
        ...page,
        unreadCount: Math.max(0, page.unreadCount - 1),
        items: page.items.map((item) => (
          item.id === id && !item.readAt ? { ...item, readAt } : item
        )),
      })),
    } : data
  ));
  client.setQueryData<number>(notificationKeys.unread, (count) => Math.max(0, (count ?? 1) - 1));
}

export function useMarkNotificationReadMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: markNotificationRead,
    onSuccess: (_result, id) => patchRead(client, id, new Date().toISOString()),
  });
}

export function useMarkAllNotificationsReadMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: markAllNotificationsRead,
    onSuccess: () => {
      const readAt = new Date().toISOString();
      client.setQueryData<InfiniteData<NotificationPage>>(notificationKeys.list, (data) => (
        data ? {
          ...data,
          pages: data.pages.map((page) => ({
            ...page,
            unreadCount: 0,
            items: page.items.map((item) => item.readAt ? item : { ...item, readAt }),
          })),
        } : data
      ));
      client.setQueryData(notificationKeys.unread, 0);
    },
  });
}
