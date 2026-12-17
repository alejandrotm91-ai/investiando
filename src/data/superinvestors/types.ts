import { Holding } from "../../types";

export interface SuperinvestorHolding extends Holding {
  company: string;
  valueM: number;
  portfolioWeight: number;
  sector: string;
  reportedPrice?: number;
  avgBuyPrice?: number;
  activity?: string;
}

export interface SuperinvestorMeta {
  name: string;
  fund: string;
  institution: string;
  period: string;
  aum13F: number; // in $B
  filingDate: string;
  source: string;
  category: "Value" | "Activist" | "Growth/Tech" | "Specialty";
  categoryES: "Valor" | "Activista" | "Crecimiento/Tecnología" | "Especializado";
  descEN: string;
  descES: string;
  holdings: SuperinvestorHolding[];
  // Datos del 13F de la SEC (src/worker/sec/superinvestors13f.ts), cuando ya se han cargado
  periodEnd?: string; // cierre del trimestre (AAAA-MM-DD)
  previousPeriod?: string | null;
  accessions?: string[];
  sold?: { ticker: string | null; company: string; shares: number; valueM: number }[]; // vendidas del todo
  unmapped?: { cusip: string; company: string; valueM: number }[]; // sin ticker conocido
  optionsValueM?: number; // opciones (puts/calls), fuera de la cartera
}
