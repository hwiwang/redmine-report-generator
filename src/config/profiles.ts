import { ReportProfile } from '../redmine/types.js';
import { readAssetText } from './runtime-paths.js';

export async function loadReportProfiles(): Promise<ReportProfile[]> {
  const raw = await readAssetText('config/report-profiles.json');
  const parsed = JSON.parse(raw) as { profiles: ReportProfile[] };
  return parsed.profiles ?? [];
}
