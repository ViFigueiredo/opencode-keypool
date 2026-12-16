export type FailoverPicker = {
  pick: (sessionID: string) => string | null;
  report: (account: string, status: number) => boolean;
  assignedTo: (sessionID: string) => string | undefined;
  cooldownUntil: (account: string) => number;
};

export type FailoverEvent =
  | { ev: "failover"; from: string; to: string; status: number }
  | { ev: "exhausted"; from: string; status: number };

export type FailoverOptions = {
  picker: FailoverPicker;
  sessionID: string;
  response: Response;
  /** Reenvia o pedido com outra conta; null quando não dá para reenviar. */
  send: (account: string) => Promise<Response | null> | Response | null;
  /** Conta que de fato originou a resposta (registrada no http.request). */
  from?: string;
  maxAttempts?: number;
  onEvent?: (event: FailoverEvent) => void;
};

/**
 * Redundância na mesma chamada: em status de falha, põe a conta em cooldown e
 * refaz o pedido na próxima conta até esgotar. Eventos nunca carregam corpo/headers.
 */
export async function failover(options: FailoverOptions): Promise<Response> {
  const { picker, sessionID, send } = options;
  const emit = options.onEvent ?? (() => {});
  const maxAttempts = options.maxAttempts ?? 4;
  let response = options.response;
  let from = options.from ?? picker.assignedTo(sessionID);

  if (response.ok) return response;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (!from) return response;
    if (!picker.report(from, response.status)) return response;

    const next = picker.pick(sessionID);
    if (!next) {
      emit({ ev: "exhausted", from, status: response.status });
      return response;
    }

    const retry = await send(next);
    if (!retry) {
      emit({ ev: "exhausted", from, status: response.status });
      return response;
    }

    if (next !== from) {
      emit({ ev: "failover", from, to: next, status: response.status });
    }
    response = retry;
    from = next;
    if (response.ok) return response;
  }

  emit({ ev: "exhausted", from: from ?? "", status: response.status });
  return response;
}
