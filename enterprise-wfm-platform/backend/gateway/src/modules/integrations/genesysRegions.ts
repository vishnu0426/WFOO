/**
 * Genesys Cloud regions, from https://help.genesys.cloud/articles/aws-regions-for-genesys-cloud-deployment/ (read 2026-12-07).
 * Sign-in is https://login.<domain>, the API https://api.<domain>. Its own file so the preset list and the sign-in share it without importing each other.
 */
export const GENESYS_REGIONS: Record<string, [domain: string, label: string]> = {
  'us-east-1': ['mypurecloud.com', 'US East (Virginia)'], 'us-east-2': ['use2.us-gov-pure.cloud', 'FedRAMP (Ohio)'], 'us-west-2': ['usw2.pure.cloud', 'US West (Oregon)'],
  'ca-central-1': ['cac1.pure.cloud', 'Canada'], 'sa-east-1': ['sae1.pure.cloud', 'São Paulo'], 'mx-central-1': ['mxc1.pure.cloud', 'Mexico'],
  'eu-central-1': ['mypurecloud.de', 'Frankfurt'], 'eu-west-1': ['mypurecloud.ie', 'Dublin'], 'eu-west-2': ['euw2.pure.cloud', 'London'], 'eu-central-2': ['euc2.pure.cloud', 'Zurich'],
  'eusc-de-east-1': ['edee1.eusc-pure.cloud', 'European Sovereign (Brandenburg)'], 'me-central-1': ['mec1.pure.cloud', 'UAE'],
  'ap-south-1': ['aps1.pure.cloud', 'Mumbai'], 'ap-northeast-1': ['mypurecloud.jp', 'Tokyo'], 'ap-northeast-2': ['apne2.pure.cloud', 'Seoul'], 'ap-northeast-3': ['apne3.pure.cloud', 'Osaka'],
  'ap-southeast-1': ['apse1.pure.cloud', 'Singapore'], 'ap-southeast-2': ['mypurecloud.com.au', 'Sydney'],
};

export function genesysDomain(region: string): string {
  const r = GENESYS_REGIONS[region];
  if (!r) throw new Error(`Choose the Genesys region of your organisation ('${region ?? ''}' is not one we know).`);
  return r[0];
}
