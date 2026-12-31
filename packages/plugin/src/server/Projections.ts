import { Opening } from "../Opening.ts";
import type { Projection } from "./Projection.ts";

/** Fills tables with what follows from what threads say. Each is kept filled while the plugin runs, and goes on later. */
export class Projections extends Opening<Projections, Projection>()("@loft/plugin/server/Projections") {}
