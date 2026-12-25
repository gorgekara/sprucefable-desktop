import type { ProviderStatus } from "@shared/types";

export function providerAvailable(provider: ProviderStatus) {
  return provider.installed && provider.authenticated && provider.acpConnected && provider.models.length > 0;
}

// A saved selection is never replaced by another provider, even when they
// advertise the same model ID. Keep missing models visible until the user picks one.
export function resolveComposerProvider(
  prefs: { providerId?: string; model: string | null; thoughtLevel: string | null },
  activeProviderId: string,
  providers: ProviderStatus[],
  allowedProviderIds?: string[] | null
) {
  const id = prefs.providerId ?? activeProviderId;
  const provider = providers.find((p) => p.providerId === id) ?? null;
  const name =
    provider?.providerName ?? (id === "codex" ? "Codex" : id === "antigravity" ? "Antigravity" : id);
  const models = provider?.models ?? [];
  const model = prefs.model ?? provider?.defaultModel ?? models[0]?.value ?? null;
  const selected = models.find((m) => m.value === model);
  const modelName = selected?.name ?? model ?? "No model";
  const thoughtLevel = prefs.thoughtLevel ?? provider?.defaultThoughtLevel ?? null;
  const permitted = (id: string) => !allowedProviderIds || allowedProviderIds.includes(id);
  const issue = !permitted(id)
    ? "Disabled for this project"
    : !provider
      ? "Unavailable"
      : !provider.installed
        ? "Not installed"
        : !provider.authenticated
          ? "Signed out"
          : !provider.acpConnected
            ? "Disconnected"
            : !selected
              ? "Model unavailable"
              : null;
  const alternate = issue
    ? providers.find((p) => p.providerId !== id && permitted(p.providerId) && providerAvailable(p))
    : undefined;
  const alternateModel =
    alternate?.models.find((m) => m.value === alternate.defaultModel) ?? alternate?.models[0];
  return { provider, id, name, model, modelName, thoughtLevel, issue, alternate, alternateModel };
}
