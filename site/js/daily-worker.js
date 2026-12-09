/* La taratura della sfida del giorno in sottofondo (vedi computeChallenge in
 * daily.js): riceve la data, risponde con la sfida. Niente rete, niente pagina. */

import { challengeFor } from "./daily.js";

self.onmessage = (event) => {
  self.postMessage(challengeFor(String(event.data)));
};
