export type WriteSource = 'agent' | 'operator' | 'public_data';
export type Playbook = 'onboardingBootstrap' | 'macroScan' | 'industryDeepDive' | 'localMarketHunt' | 'eventScout' | 'customMission' | 'noteCaptureEnrich' | 'copilot';
export type GeographyMode = 'local_tiers' | 'cities' | 'states' | 'us_national';
export type AgentProvider = 'auto' | 'claude' | 'codex' | 'antigravity';
export type RecordData = Record<string, unknown>;

export type IndustryResearchPlaybook = Extract<Playbook, 'macroScan' | 'industryDeepDive' | 'localMarketHunt'>;

export interface IndustryResearch {
  scanned: boolean;
  deepDive: boolean;
  valueChainNodes: number;
  localOpportunities: number;
  localHuntCompleted: boolean;
  active: Partial<Record<IndustryResearchPlaybook, 'queued' | 'running'>>;
}
