import { Candidate } from '../types';

/**
 * Whether a joiner is based outside India.
 *
 * The flag lives on the joining location (JoiningLocation.isInternational, set by the
 * location form and forced on whenever the country is not India), and the candidate
 * carries the same facts as region and officeCountry when the location record is not
 * attached. All three are checked so a candidate is never shown an address that the
 * location record marks as international.
 */
export function isInternationalCandidate(candidate?: Partial<Candidate> | null): boolean {
  if (!candidate) return false;

  if (candidate.joiningLocation?.isInternational) return true;

  const region = (candidate.region || '').trim().toLowerCase();
  if (region && region !== 'india') return true;

  const country = (candidate.officeCountry || candidate.joiningLocation?.country || '').trim().toLowerCase();
  return country !== '' && country !== 'india';
}

/** The short label for a joiner's office, used when the full address must not be shown. */
export function getCandidateOfficeLabel(candidate?: Partial<Candidate> | null): string {
  if (!candidate) return '';
  const locationName = candidate.joiningLocation?.name || candidate.officeCity || '';
  const country = candidate.officeCountry || candidate.joiningLocation?.country || '';
  if (!country) return locationName;
  if (locationName.toLowerCase().includes(country.toLowerCase())) return locationName;
  return `${locationName}, ${country}`;
}
