import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import MediaGroupCard from "@/components/MediaGroupCard";
import PagePagination from "@/components/PagePagination";
import { ErrorState, LoadingState } from "@/components/PageState";
import SectionHeader from "@/components/SectionHeader";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useSession } from "@/components/SessionProvider";
import { api } from "@/lib/api";

const TrashPage = () => {
  const [page, setPage] = useState(1);
  const queryClient = useQueryClient();
  const { t } = useSession();

  const query = useQuery({
    queryKey: ["trash", page],
    queryFn: () => api.getTrash(page),
  });

  useEffect(() => {
    if (query.data && query.data.page !== page) {
      setPage(query.data.page);
    }
  }, [page, query.data]);

  const restoreMutation = useMutation({
    mutationFn: (paths: string[]) => api.restoreTrash(paths),
    onSuccess: async () => {
      await queryClient.invalidateQueries();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const deleteMutation = useMutation({
    mutationFn: (paths: string[]) => api.deleteTrash(paths),
    onSuccess: async () => {
      await queryClient.invalidateQueries();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const isMutating = restoreMutation.isPending || deleteMutation.isPending;

  if (query.isLoading) {
    return <LoadingState label={t("loading")} />;
  }

  if (query.isError || !query.data) {
    return (
      <ErrorState
        message={t("errorPrefix", { message: query.error?.message ?? "Unknown error" })}
        retryLabel={t("retry")}
        onRetry={() => void query.refetch()}
      />
    );
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        badge={t("trash")}
        title={t("trashItems")}
        description={t("totalItems", { count: query.data.total_items })}
        icon={Trash2}
        tone="destructive"
        actions={
          <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
            {t("refresh")}
          </Button>
        }
      />

      {query.data.items.length === 0 ? (
        <LoadingState label={t("noTrash")} />
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {query.data.items.map((group) => {
            const paths = group.items.map((item) => item.path);
            return (
              <MediaGroupCard
                key={paths.join("|")}
                group={group}
                actions={
                  <>
                    <Button
                      size="sm"
                      disabled={isMutating}
                      onClick={() => restoreMutation.mutate(paths)}
                    >
                      {t("restore")}
                    </Button>
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button size="sm" variant="destructive" disabled={isMutating}>
                          {t("deleteForever")}
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>{t("deleteForeverTitle")}</AlertDialogTitle>
                          <AlertDialogDescription>
                            {t("deleteForeverDescription")}
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
                          <AlertDialogAction
                            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                            disabled={isMutating}
                            onClick={() => deleteMutation.mutate(paths)}
                          >
                            {t("deleteForever")}
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </>
                }
              />
            );
          })}
        </div>
      )}

      <PagePagination
        page={query.data.page}
        totalPages={query.data.total_pages}
        onPageChange={setPage}
      />
    </div>
  );
};

export default TrashPage;
