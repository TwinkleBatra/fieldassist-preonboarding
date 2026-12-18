import React from 'react';
import { Calendar, MapPin, Clock, CheckCircle2, AlertCircle, Sparkles, UserCheck } from 'lucide-react';
import { Candidate } from '../../types';
import { formatJoiningDate, getDaysUntilJoining, getCandidateAccessInfo, getWelcomeBadge, WelcomeBadge } from '../../utils/dateUtils';
import { toTitleCase } from '../../utils/textUtils';

import { isInternationalCandidate, getCandidateOfficeLabel } from '../../utils/candidateLocation';

interface WelcomeBannerProps {
  candidate: Candidate;
  onNavigateToSection: (sectionId: string) => void;
}

export const WelcomeBanner: React.FC<WelcomeBannerProps> = ({
  candidate,
  onNavigateToSection
}) => {
  const daysLeft = getDaysUntilJoining(candidate.joiningDate);
  const accessInfo = getCandidateAccessInfo(candidate.joiningDate);

  const getStatusBadge = (badge: WelcomeBadge) => {
    const icon = badge.tone === 'ready' ? CheckCircle2
      : badge.tone === 'review' || badge.tone === 'pending' ? (badge.tone === 'review' ? Clock : AlertCircle)
      : badge.tone === 'countdown' ? Sparkles
      : UserCheck;
    const Icon = icon;
    const styles: Record<WelcomeBadge['tone'], string> = {
      ready: 'bg-emerald-100 text-emerald-800 border-emerald-200',
      review: 'bg-amber-100 text-amber-800 border-amber-200',
      pending: 'bg-amber-100 text-amber-800 border-amber-200',
      countdown: 'bg-purple-100 text-purple-800 border-purple-200',
      neutral: 'bg-slate-100 text-slate-800 border-slate-200'
    };
    const iconStyles: Record<WelcomeBadge['tone'], string> = {
      ready: 'text-emerald-600',
      review: 'text-amber-600',
      pending: 'text-amber-600',
      countdown: 'text-purple-600',
      neutral: 'text-slate-600'
    };

    return (
      <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border ${styles[badge.tone]}`}>
        <Icon className={`w-3.5 h-3.5 ${iconStyles[badge.tone]}`} />
        {badge.label}
      </span>
    );
  };

  const officeAddress = (candidate.officeAddress || candidate.joiningLocation?.officeAddress || '').trim();
  const officeLine = isInternationalCandidate(candidate)
    ? getCandidateOfficeLabel(candidate)
    : officeAddress || getCandidateOfficeLabel(candidate);

  const formattedJoiningDate = formatJoiningDate(candidate.joiningDate, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric'
  });

  return (
    <div className="candidate-hero bg-white border border-[#e0e7f8] rounded-2xl px-5 py-5 sm:px-7 sm:py-6 lg:px-8 text-[#1c2a7a] shadow-sm relative">

      <div className="relative z-10 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 lg:gap-6">

        {/* Left Side: Personal Info */}
        <div className="space-y-3 max-w-2xl">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-medium bg-[#eef2fe] text-[#1c2a7a] border border-[#dbe3f5]">
              <Sparkles className="w-3 h-3 text-[#3d4ee8]" />
              Welcome to the Squad
            </span>
            {getStatusBadge(getWelcomeBadge(candidate))}
          </div>

          <div>
            <h1 className="text-xl sm:text-2xl lg:text-[28px] font-semibold tracking-tight text-[#1c2a7a] leading-tight">
              Welcome, {toTitleCase(candidate.name)}
            </h1>
            <p className="mt-1.5 text-[15px] leading-relaxed text-[#3d4453]">
              We are thrilled to have you join FieldAssist as <span className="text-[#1c2a7a] font-semibold">{candidate.role}</span> in the <span className="text-[#1c2a7a] font-semibold">{candidate.department}</span> team.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-y-2 gap-x-5 text-[15px] text-[#5f6b85] pt-1">
            <div className="flex items-center gap-1.5">
              <Calendar className="w-4 h-4 text-[#3d4ee8] shrink-0" />
              <span>Joining: <strong className="text-[#1c2a7a] font-semibold">{formattedJoiningDate}</strong></span>
            </div>
            <div className="flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-[#3d4ee8] shrink-0" />
              <span>Time: <strong className="text-[#1c2a7a] font-semibold">{candidate.reportingTime} {candidate.timeZone ? `(${candidate.timeZone})` : ''}</strong></span>
            </div>
            <div className="flex items-center gap-1.5">
              <MapPin className="w-4 h-4 text-[#3d4ee8] shrink-0" />
              <span>Office: <strong className="text-[#1c2a7a] font-semibold">{officeLine}</strong></span>
            </div>
          </div>
        </div>

        {/* Right Side: Days Countdown Card & Quick Actions */}
        <div className="bg-[#eef2fe] border border-[#dbe3f5] rounded-xl p-4 flex flex-col sm:flex-row lg:flex-col items-center justify-between gap-3 min-w-[240px] sm:min-w-[280px] text-center">
          
          {accessInfo.isGracePeriod ? (
            <div className="space-y-1.5 w-full py-1">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-emerald-400/20 text-emerald-300 border border-emerald-400/30">
                <CheckCircle2 className="w-3 h-3 text-emerald-300" />
                Active Joiner • Day {accessInfo.graceDayNumber}
              </span>
              <p className="text-sm sm:text-base font-black text-white tracking-tight leading-snug px-1">
                🎉 Welcome to FieldAssist! You are now an active team member.
              </p>
              <p className="text-[11px] text-purple-200">
                Pre-Onboarding records submitted & locked.
              </p>
            </div>
          ) : (
            <div className="space-y-0.5">
              <span className="text-xs uppercase tracking-wider font-semibold text-purple-200">
                Countdown to Day 1
              </span>
              <div className="text-2xl sm:text-3xl font-black text-white tracking-tight flex items-baseline justify-center gap-1.5">
                <span>{daysLeft > 0 ? daysLeft : 0}</span>
                <span className="text-xs sm:text-sm font-semibold text-purple-200">{daysLeft === 1 ? 'day to go' : 'days to go'}</span>
              </div>
              <p className="text-[11px] text-purple-200">
                Form completion: <strong className="text-white">{candidate.formData.completionPercentage}%</strong>
              </p>
            </div>
          )}

          <div className="w-full">
            {accessInfo.isGracePeriod ? (
              <button
                onClick={() => onNavigateToSection('first-day-info')}
                className="w-full bg-white text-purple-900 hover:bg-purple-50 font-bold px-3.5 py-2 rounded-lg text-xs transition shadow-md flex items-center justify-center gap-2 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>View First-Day Guide</span>
              </button>
            ) : candidate.formData.completionPercentage < 100 ? (
              <button
                onClick={() => onNavigateToSection('pre-onboarding-form')}
                className="w-full bg-white text-purple-900 hover:bg-purple-50 font-bold px-3.5 py-2 rounded-lg text-xs transition shadow-md flex items-center justify-center gap-2 cursor-pointer"
              >
                <span>Complete Pre-Onboarding Form</span>
              </button>
            ) : (
              <button
                onClick={() => onNavigateToSection('first-day-info')}
                className="w-full bg-emerald-500 hover:bg-emerald-600 text-white font-bold px-3.5 py-2 rounded-lg text-xs transition shadow-md flex items-center justify-center gap-2 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>View First-Day Guide</span>
              </button>
            )}
          </div>

        </div>

      </div>

    </div>
  );
};
