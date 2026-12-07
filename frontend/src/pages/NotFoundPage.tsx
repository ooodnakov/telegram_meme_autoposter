import { Link } from "@tanstack/react-router";
import { Compass } from "lucide-react";
import { buttonClasses } from "@/components/ui/button-styles";
import { EmptyState } from "@/components/ui/PageState";
import { useSession } from "@/providers/SessionProvider";

export function NotFoundPage() {
  const { t } = useSession();

  return (
    <div className="mx-auto max-w-lg py-12">
      <EmptyState
        icon={<Compass className="h-5 w-5" />}
        title={t("pageNotFound")}
        action={
          <Link to="/" className={buttonClasses({ variant: "primary", size: "md" })}>
            {t("backToDashboard")}
          </Link>
        }
      />
    </div>
  );
}

export default NotFoundPage;
