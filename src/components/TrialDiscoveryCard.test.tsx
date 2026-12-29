import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getPlanStatus,
  getTrialConfig,
  type PlanStatus,
  type TrialOffer,
} from "../billing/client";
import { TrialDiscoveryCard } from "./TrialDiscoveryCard";

const state = vi.hoisted(() => ({
  variant: true,
  assigned: true,
  description: true,
  account: null as { id: string; token: string } | null,
  recordUse: vi.fn(),
  exposure: vi.fn(),
}));

vi.mock("../sync/DriveSyncContext", () => ({
  useOptionalDriveSync: () => ({ available: true, account: state.account }),
}));
vi.mock("../experiments/ExperimentContext", () => ({
  useExperiment: () => ({
    assigned: () => state.assigned,
    enabled: (key: string) =>
      key === "meal-ai-trial-discovery" ? state.variant : state.description,
    recordUse: state.recordUse,
  }),
  useExperimentExposure: (key: string, visible: boolean) =>
    state.exposure(key, visible),
}));
vi.mock("../billing/client", () => ({
  getTrialConfig: vi.fn(),
  getPlanStatus: vi.fn(),
}));

const offer: TrialOffer = {
  trialEnabled: true,
  trialLimit: 5,
  trialPeriodDays: null,
};
const plan: PlanStatus = {
  active: false,
  cancelled: false,
  renewalActive: false,
  paidThrough: null,
  nextCharge: null,
  usedToday: 0,
  dailyLimit: 10,
  trialEnabled: true,
  trialUsed: 0,
  trialLimit: 5,
};
function publicOffer(value: TrialOffer) {
  vi.mocked(getTrialConfig).mockImplementation(async (onOffer) => {
    onOffer?.(value);
    return value.trialEnabled;
  });
}

function renderCard(emptyDiary = false, hasUsedMealAi = false) {
  return render(
    <MemoryRouter>
      <Routes>
        <Route
          path="/"
          element={
            <TrialDiscoveryCard
              emptyDiary={emptyDiary}
              hasUsedMealAi={hasUsedMealAi}
            />
          }
        />
        <Route path="/alimentacao" element={<h1>Nova refeição</h1>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  localStorage.clear();
  state.variant = true;
  state.assigned = true;
  state.description = true;
  state.account = null;
  publicOffer(offer);
  vi.mocked(getPlanStatus).mockResolvedValue(plan);
});

describe("descoberta das análises grátis na tela inicial", () => {
  it("não consulta a oferta se o experimento não estiver configurado", () => {
    state.assigned = false;
    state.variant = false;
    renderCard(true);
    expect(getTrialConfig).not.toHaveBeenCalled();
    expect(
      screen.getByRole("link", { name: "Conhecer o teste de IA" }),
    ).toBeInTheDocument();
  });

  it("mantém a oferta explícita mesmo depois de criar registros manuais", async () => {
    const user = userEvent.setup();
    renderCard();
    expect(
      await screen.findByRole("heading", {
        name: "Até 5 análises de refeições grátis",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Entre com Google/)).toBeInTheDocument();
    expect(
      screen.getByText(/Sem cartão ou cobrança automática/),
    ).toBeInTheDocument();
    expect(state.exposure).toHaveBeenLastCalledWith(
      "meal-ai-trial-discovery",
      true,
    );
    await user.click(
      screen.getByRole("link", { name: "Experimentar IA grátis" }),
    );
    expect(
      screen.getByRole("heading", { name: "Nova refeição" }),
    ).toBeInTheDocument();
    expect(state.recordUse).toHaveBeenCalledWith("meal-ai-trial-discovery");
    expect(getPlanStatus).not.toHaveBeenCalled();
  });

  it("permite rejeitar o convite e respeita a escolha ao voltar à página", async () => {
    const user = userEvent.setup();
    const first = renderCard(true);
    await screen.findByRole("link", { name: "Experimentar IA grátis" });
    await user.click(screen.getByRole("button", { name: "Agora não" }));
    expect(
      screen.queryByRole("link", { name: "Experimentar IA grátis" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Seu diário é gratuito" }),
    ).toBeInTheDocument();
    expect(state.recordUse).not.toHaveBeenCalled();
    expect(state.exposure).toHaveBeenLastCalledWith(
      "meal-ai-trial-discovery",
      false,
    );

    first.unmount();
    vi.mocked(getTrialConfig).mockClear();
    state.account = { id: "account-1", token: "synthetic" };
    renderCard(true);
    expect(getTrialConfig).not.toHaveBeenCalled();
    expect(getPlanStatus).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("link", { name: "Experimentar IA grátis" }),
    ).not.toBeInTheDocument();
  });

  it("respeita a rejeição mesmo quando o experimento volta ao controle", async () => {
    const user = userEvent.setup();
    const first = renderCard(true);
    await screen.findByRole("link", { name: "Experimentar IA grátis" });
    await user.click(screen.getByRole("button", { name: "Agora não" }));
    first.unmount();

    state.variant = false;
    state.assigned = false;
    renderCard(true);
    expect(
      screen.getByRole("heading", { name: "Seu diário é gratuito" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Conhecer o teste de IA" }),
    ).not.toBeInTheDocument();
  });

  it("usa o saldo da conta conectada, sem prometer a oferta pública", async () => {
    state.account = { id: "account-1", token: "synthetic" };
    vi.mocked(getPlanStatus).mockResolvedValue({ ...plan, trialLimit: 3 });
    renderCard();
    expect(
      await screen.findByRole("heading", {
        name: "Até 3 análises de refeições grátis",
      }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Entre com Google/)).not.toBeInTheDocument();
    expect(getTrialConfig).not.toHaveBeenCalled();
  });

  it.each([
    { active: true },
    { trialUsed: 1 },
    { trialExpired: true },
    { trialEnabled: false },
    { trialEndsAt: "2027-01-10T00:00:00Z" },
  ])(
    "não promove o teste para uma conta que já o iniciou ou não pode usá-lo",
    async (status) => {
      state.account = { id: "account-1", token: "synthetic" };
      vi.mocked(getPlanStatus).mockResolvedValue({ ...plan, ...status });
      renderCard(true);
      await waitFor(() => expect(getPlanStatus).toHaveBeenCalled());
      expect(
        screen.getByRole("heading", { name: "Seu diário é gratuito" }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("link", { name: "Experimentar IA grátis" }),
      ).not.toBeInTheDocument();
    },
  );

  it("não consulta nem mostra a oferta após o primeiro registro assistido", () => {
    renderCard(false, true);
    expect(getTrialConfig).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("link", { name: "Experimentar IA grátis" }),
    ).not.toBeInTheDocument();
  });

  it("não promete teste quando a oferta pública estiver desligada", async () => {
    publicOffer({ ...offer, trialEnabled: false });
    renderCard(true);
    await waitFor(() => expect(getTrialConfig).toHaveBeenCalled());
    expect(
      screen.getByRole("heading", { name: "Seu diário é gratuito" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Experimentar IA grátis" }),
    ).not.toBeInTheDocument();
  });

  it("mostra o prazo e limite diário quando houver uma campanha", async () => {
    state.description = false;
    publicOffer({ ...offer, trialLimit: 4, trialPeriodDays: 14 });
    renderCard();
    expect(
      await screen.findByRole("heading", {
        name: "Teste grátis de IA por 14 dias",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText(/até 4 análises por dia/)).toBeInTheDocument();
    expect(screen.queryByText(/descreva seu prato/)).not.toBeInTheDocument();
  });

  it("mantém o aviso vigente no controle e mede o clique elegível", async () => {
    state.variant = false;
    const user = userEvent.setup();
    renderCard(true);
    await waitFor(() =>
      expect(state.exposure).toHaveBeenLastCalledWith(
        "meal-ai-trial-discovery",
        true,
      ),
    );
    expect(
      screen.getByRole("heading", { name: "Seu diário é gratuito" }),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("link", { name: "Conhecer o teste de IA" }),
    );
    expect(state.recordUse).toHaveBeenCalledWith("meal-ai-trial-discovery");
  });
});
