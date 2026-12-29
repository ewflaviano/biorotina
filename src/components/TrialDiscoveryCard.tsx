import { Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  getPlanStatus,
  getTrialConfig,
  type TrialOffer,
} from "../billing/client";
import {
  useExperiment,
  useExperimentExposure,
} from "../experiments/ExperimentContext";
import { useOptionalDriveSync } from "../sync/DriveSyncContext";

const key = "meal-ai-trial-discovery";
const dismissedKey = "biorotina:meal-ai-trial-dismissed";

function wasDismissed(): boolean {
  try {
    return localStorage.getItem(dismissedKey) === "1";
  } catch {
    return false;
  }
}

interface AvailableOffer {
  accountId: string | null;
  offer: TrialOffer | null;
}

export function TrialDiscoveryCard({
  emptyDiary,
  hasUsedMealAi,
}: {
  emptyDiary: boolean;
  hasUsedMealAi: boolean;
}) {
  const experiment = useExperiment();
  const drive = useOptionalDriveSync();
  const accountId = drive?.account?.id ?? null;
  const token = drive?.account?.token;
  const [dismissed, setDismissed] = useState(wasDismissed);
  const canOffer =
    !dismissed &&
    experiment.assigned(key) &&
    !hasUsedMealAi &&
    Boolean(drive?.available) &&
    (!accountId || Boolean(token));
  const [available, setAvailable] = useState<AvailableOffer | null>(null);

  useEffect(() => {
    if (!canOffer) return;
    let active = true;
    const show = (offer: TrialOffer | null) => {
      if (active) setAvailable({ accountId, offer });
    };
    if (accountId) {
      if (token) {
        void getPlanStatus(token)
          .then((status) => {
            show(
              !status.active &&
                status.trialEnabled &&
                !status.trialExpired &&
                !status.trialEndsAt &&
                status.trialUsed === 0
                ? {
                    trialEnabled: true,
                    trialLimit: status.trialLimit,
                    trialPeriodDays: status.trialPeriodDays ?? null,
                  }
                : null,
            );
          })
          .catch(() => show(null));
      }
    } else {
      void getTrialConfig((offer) =>
        show(offer.trialEnabled ? offer : null),
      ).catch(() => show(null));
    }
    return () => {
      active = false;
    };
  }, [accountId, token, canOffer]);

  const offer =
    canOffer && available?.accountId === accountId ? available.offer : null;

  useExperimentExposure(key, Boolean(offer));
  const enabled = experiment.enabled(key);
  const recordUse = () => {
    if (offer) experiment.recordUse(key);
  };

  function dismiss() {
    setDismissed(true);
    try {
      localStorage.setItem(dismissedKey, "1");
    } catch {
      // The invitation can be dismissed even when browser storage is unavailable.
    }
  }

  if (enabled && offer) {
    return (
      <section
        className="panel trial-discovery-card"
        aria-labelledby="free-diary-title"
      >
        <h2 id="free-diary-title">
          {offer.trialPeriodDays
            ? `Teste grátis de IA por ${offer.trialPeriodDays} dias`
            : `Até ${offer.trialLimit} análises de refeições grátis`}
        </h2>
        <p>
          {experiment.enabled("food-description-ai")
            ? "Tire uma foto ou descreva seu prato."
            : "Tire uma foto do seu prato."}{" "}
          A IA sugere alimentos e calorias para você revisar.
        </p>
        {offer.trialPeriodDays && (
          <p>
            Faça até {offer.trialLimit} análises por dia. O prazo começa na
            primeira análise.
          </p>
        )}
        {!accountId && <p>Entre com Google para conferir sua cota.</p>}
        <p className="muted">
          Sem cartão ou cobrança automática. Seu diário manual continua
          gratuito.
        </p>
        <div className="trial-discovery-actions">
          <Link
            className="button primary"
            to="/alimentacao"
            onClick={recordUse}
          >
            <Sparkles size={18} aria-hidden="true" />
            Experimentar IA grátis
          </Link>
          <button className="button secondary" type="button" onClick={dismiss}>
            Agora não
          </button>
        </div>
      </section>
    );
  }

  if (!emptyDiary) return null;
  return (
    <section className="panel" aria-labelledby="free-diary-title">
      <h2 id="free-diary-title">Seu diário é gratuito</h2>
      <p>
        Registre sua rotina manualmente, sem assinatura.
        {!enabled &&
          !dismissed &&
          " A análise de refeições com IA é opcional e tem um teste grátis com sua conta Google."}
      </p>
      {!enabled && !dismissed && (
        <Link
          className="button secondary"
          to="/alimentacao"
          onClick={recordUse}
        >
          Conhecer o teste de IA
        </Link>
      )}
    </section>
  );
}
