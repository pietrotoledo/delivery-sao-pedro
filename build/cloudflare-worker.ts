import handler from "vinext/server/fetch-handler";
import { retryOrderNotifications } from "../lib/order-notifications";
import { releaseExpiredOrders } from "../lib/stock";
import { secureResponse } from "../lib/security-headers";
import { processBroadcasts } from "../lib/broadcasts";

const worker = {
  async fetch(request: Request, env: Cloudflare.Env, ctx: ExecutionContext) {
    return secureResponse(request, await handler.fetch(request, env, ctx));
  },
  scheduled(_controller: ScheduledController, _env: Cloudflare.Env, ctx: ExecutionContext) {
    ctx.waitUntil((async () => {
      await releaseExpiredOrders().catch(error => console.error("Falha ao liberar estoque de Pix vencidos", error));
      await retryOrderNotifications({ spaced: true });
      // Convites por WhatsApp vêm depois dos avisos de pedido, um ou dois por rodada.
      await processBroadcasts().catch(error => console.error("Falha ao enviar convites", error));
    })());
  },
};

export default worker;
