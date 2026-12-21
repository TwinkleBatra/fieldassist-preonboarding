import React, { useState, useEffect } from 'react';
import { Header } from './components/Header';
import { WelcomeBanner } from './components/candidate/WelcomeBanner';
import { FirstDayInfo } from './components/candidate/FirstDayInfo';
import { PreOnboardingForm } from './components/candidate/PreOnboardingForm';
import { OnboardingStatusTracker } from './components/candidate/OnboardingStatusTracker';
import { CandidateFAQ } from './components/candidate/CandidateFAQ';
import { ContactHRModal } from './components/candidate/ContactHRModal';
import { CandidateLoginModal } from './components/candidate/CandidateLoginModal';
import { FormReminderModal } from './components/candidate/FormReminderModal';
import { HRDashboard } from './components/hr/HRDashboard';
import { CandidateDetailModal } from './components/hr/CandidateDetailModal';
import { AddCandidateModal } from './components/hr/AddCandidateModal';
import { EditCandidateModal } from './components/hr/EditCandidateModal';
import { AddedCandidateSuccessModal } from './components/hr/AddedCandidateSuccessModal';
import { LocationModal } from './components/hr/LocationModal';
import { LocationManagerModal } from './components/hr/LocationManagerModal';
import { HRAuthModal } from './components/hr/HRAuthModal';
import { PostOnboardingTransitionView } from './components/candidate/PostOnboardingTransitionView';
import { SaveStatusBanner } from './components/candidate/SaveStatusBanner';
import { getCandidateAccessInfo } from './utils/dateUtils';
import { getHRBPForDepartment } from './utils/hrbp';
import { lookupCandidateInFirestore } from './lib/firebase';
import { getStoredHRSession, verifyHRSession, signOutHR } from './services/hrSessionAuth';
import { clearCandidateSession } from './services/candidateSessionAuth';

import {
  getCandidates,
  getActiveCandidateId,
  setActiveCandidateId,
  updateCandidateForm,
  updateDocumentStatus,
  addCandidate,
  saveCandidate,
  updateCandidateCoreDetails,
  CandidateCoreDetailsUpdate,
  deleteCandidate,
  getFAQs,
  submitHRQuery,
  getLocations,
  saveLocation,
  deleteLocation,
  syncCandidatesWithFirestore,
  updateCandidateSchedule,
  regenerateAccessCode,
  ensureLatestSchedule,
  enrichCandidateWithLocation
} from './services/candidateStorage';
import { dispatchCandidateEmail } from './services/emailDispatcherService';
import { Candidate, CandidateFormData, FAQItem, OnboardingStatus, RequiredDocument, JoiningLocation, FirstDayScheduleItem } from './types';
import { Calendar, ClipboardList, CheckCircle2, HelpCircle, User, MessageSquare } from 'lucide-react';
import { getCandidateAccessUrl } from './utils/appUrl';

/**
 * Two separate pages, each with its own login:
 *   /admin (legacy /hr)  HR admin page, gated by the HR email + code session
 *   everything else      candidate page, gated by the candidate access code
 */
const ADMIN_PATHS = ['/admin', '/hr'];

function isAdminPath(pathname: string, params: URLSearchParams): boolean {
  const onAdminPath = ADMIN_PATHS.some(
    (path) => pathname === path || pathname.startsWith(path + '/')
  );
  return onAdminPath || params.get('view') === 'hr';
}

export default function App() {
  const [activeView, setActiveView] = useState<'candidate' | 'hr'>('candidate');
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [locations, setLocations] = useState<JoiningLocation[]>([]);
  const [activeCandidateId, setActiveCandidateIdState] = useState<string>('');
  const [faqs, setFaqs] = useState<FAQItem[]>([]);
  
  // Auth & Access States
  const [isCandidateLoggedIn, setIsCandidateLoggedIn] = useState<boolean>(false);
  const [isHRAuthenticated, setIsHRAuthenticated] = useState<boolean>(() => getStoredHRSession() !== null);
  const [hrEmail, setHrEmail] = useState<string | null>(() => getStoredHRSession()?.email || null);
  const [firestoreError, setFirestoreError] = useState<string | null>(null);

  // Active Candidate Portal Tab
  const [candidateTab, setCandidateTab] = useState<'overview' | 'form' | 'tracker' | 'faqs'>('overview');

  // Modals
  const [isCandidateLoginModalOpen, setIsCandidateLoginModalOpen] = useState(false);
  const [isFormReminderOpen, setIsFormReminderOpen] = useState(false);
  const [isHRAuthModalOpen, setIsHRAuthModalOpen] = useState(false);
  const [isContactHROpen, setIsContactHROpen] = useState(false);
  const [isAddCandidateOpen, setIsAddCandidateOpen] = useState(false);
  const [newlyAddedCandidate, setNewlyAddedCandidate] = useState<Candidate | null>(null);
  const [isLocationManagerOpen, setIsLocationManagerOpen] = useState(false);
  const [isLocationModalOpen, setIsLocationModalOpen] = useState(false);
  const [editingLocation, setEditingLocation] = useState<JoiningLocation | null>(null);
  const [inspectCandidate, setInspectCandidate] = useState<Candidate | null>(null);
  const [candidateToEdit, setCandidateToEdit] = useState<Candidate | null>(null);
  const [unmatchedUrlCode, setUnmatchedUrlCode] = useState<string>('');

  // Restore the HR session saved on this device and re-check it with the server
  useEffect(() => {
    let cancelled = false;

    verifyHRSession().then(session => {
      if (cancelled) return;
      if (!session) {
        setHrEmail(null);
        setIsHRAuthenticated(false);
        return;
      }
      setHrEmail(session.email);
      setIsHRAuthenticated(true);
      syncCandidatesWithFirestore().then(synced => {
        if (synced && synced.length > 0) {
          setCandidates(synced);
        }
      }).catch(err => {
        console.warn('Sync candidates on HR session restore notice:', err);
      });
    }).catch(() => {});

    return () => {
      cancelled = true;
    };
  }, []);

  // Synchronize route with URL path: /admin is the HR page, everything else is the candidate page
  useEffect(() => {
    const handleLocationChange = async () => {
      const pathname = window.location.pathname;
      const urlParams = new URLSearchParams(window.location.search);
      const isHr = isAdminPath(pathname, urlParams);

      if (isHr) {
        setActiveView('hr');
        const session = getStoredHRSession();
        if (session) {
          setHrEmail(session.email);
          setIsHRAuthenticated(true);
          setIsHRAuthModalOpen(false);
        } else {
          setIsHRAuthenticated(false);
          setIsHRAuthModalOpen(true);
        }
      } else {
        setActiveView('candidate');
        setIsHRAuthModalOpen(false);
      }
    };

    handleLocationChange();
    window.addEventListener('popstate', handleLocationChange);
    return () => window.removeEventListener('popstate', handleLocationChange);
  }, []);

  // Load initial data from storage and check URL parameters for candidate auto-login
  useEffect(() => {
    const loadedLocations = getLocations();
    const loadedCandidates = getCandidates();
    const loadedFaqs = getFAQs();

    setLocations(loadedLocations);
    setCandidates(loadedCandidates);
    setFaqs(loadedFaqs);

    // Sync with backend email automation server
    fetch('/api/emails/sync-candidates', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ candidates: loadedCandidates })
    }).catch(() => {});

    // Parse URL query parameter (e.g. ?accessCode=FA-1001 or ?code=FA-1002)
    const urlParams = new URLSearchParams(window.location.search);
    const codeParam = urlParams.get('accessCode') || urlParams.get('code') || urlParams.get('email');
    const pathname = window.location.pathname;
    const isHrRoute = isAdminPath(pathname, urlParams);

    if (codeParam) {
      const trimmedCode = codeParam.trim();
      setUnmatchedUrlCode(trimmedCode);
      // Pre-cache remote candidate in background if available in Firestore, but DO NOT auto-login
      lookupCandidateInFirestore(trimmedCode).then(remoteMatch => {
        if (remoteMatch) {
          saveCandidate(remoteMatch, true).catch(() => {});
          setCandidates(prev => {
            const existingIdx = prev.findIndex(c => c.id === remoteMatch.id);
            if (existingIdx >= 0) {
              const next = [...prev];
              next[existingIdx] = remoteMatch;
              return next;
            }
            return [...prev, remoteMatch];
          });
        }
      }).catch(() => {});
    }

    // Candidate must always enter their Access Code or Email via CandidateLoginModal
    if (!isHrRoute) {
      setIsCandidateLoggedIn(false);
      setIsCandidateLoginModalOpen(true);
      setActiveView('candidate');
    }
  }, []);

  const activeCandidate = candidates.find(c => c.id === activeCandidateId) || null;

  // One nudge per visit, and only while the form is unfinished.
  useEffect(() => {
    if (!isCandidateLoggedIn || !activeCandidate) return;
    const fd = activeCandidate.formData || {};
    const status = (activeCandidate.formStatus || '').toLowerCase();
    const done = fd.isSubmitted === true || status === 'submitted' || status === 'verified' || (fd.completionPercentage ?? 0) >= 100;
    if (done) {
      setIsFormReminderOpen(false);
      return;
    }
    const key = `fa_form_nudge_${activeCandidate.id}`;
    try {
      if (sessionStorage.getItem(key) === '1') return;
      sessionStorage.setItem(key, '1');
    } catch {
      /* storage unavailable: the popup still shows once per mount */
    }
    setIsFormReminderOpen(true);
  }, [isCandidateLoggedIn, activeCandidate?.id, activeCandidate?.formStatus, activeCandidate?.formData?.completionPercentage]);

  const handleSelectCandidate = (id: string) => {
    setActiveCandidateIdState(id);
    setActiveCandidateId(id);
    setIsCandidateLoggedIn(true);
  };

  // The login modal already had the server check this candidate's code and, when it can,
  // opened a Firebase session scoped to that one candidate id.
  const handleCandidateLogin = (candidate: Candidate) => {
    // The profile the server returned may not be in this browser's list yet (a fresh
    // device, or a joiner created elsewhere), so fill in the location facts and the
    // first-day schedule before opening the portal.
    const withLocation = enrichCandidateWithLocation(candidate, locations);
    const prepared = ensureLatestSchedule(withLocation).candidate;
    setCandidates(prev => {
      const exists = prev.some(c => c.id === prepared.id);
      return exists ? prev.map(c => (c.id === prepared.id ? prepared : c)) : [...prev, prepared];
    });
    setActiveCandidateIdState(prepared.id);
    setActiveCandidateId(prepared.id);
    setIsCandidateLoggedIn(true);
    setIsCandidateLoginModalOpen(false);
    setActiveView('candidate');
  };

  const handleCandidateLogout = () => {
    clearCandidateSession();
    setIsCandidateLoggedIn(false);
    setIsCandidateLoginModalOpen(true);
  };

  const handleHRAuthSuccess = (email: string) => {
    setHrEmail(email);
    setIsHRAuthenticated(true);
    setIsHRAuthModalOpen(false);
    setActiveView('hr');
    if (window.location.pathname !== '/admin') {
      window.history.pushState({}, '', '/admin');
    }

    // Pull the full candidates collection now that this device is signed in
    syncCandidatesWithFirestore().then(synced => {
      if (synced && synced.length > 0) {
        setCandidates(synced);
      }
    }).catch(err => {
      console.warn('Sync candidates on HR auth notice:', err);
    });
  };

  const handleHRAuthClose = () => {
    setIsHRAuthModalOpen(false);
    if (!isHRAuthenticated) {
      // Redirect back to root candidate portal if HR auth closed without unlocking
      window.history.pushState({}, '', '/');
      setActiveView('candidate');
      if (!isCandidateLoggedIn) {
        setIsCandidateLoginModalOpen(true);
      }
    }
  };

  const handleExitHR = () => {
    signOutHR();
    setIsHRAuthenticated(false);
    setHrEmail(null);
    window.history.pushState({}, '', '/');
    setActiveView('candidate');
    setIsCandidateLoggedIn(false);
    setIsCandidateLoginModalOpen(true);
  };

  const handleSaveForm = (formData: Partial<CandidateFormData>, isSubmit: boolean) => {
    if (!activeCandidate) return;
    const updated = updateCandidateForm(activeCandidate.id, formData, isSubmit);
    setCandidates(getCandidates());
    if (inspectCandidate && inspectCandidate.id === activeCandidate.id) {
      setInspectCandidate(updated);
    }
  };

  const handleUploadDoc = (docId: string, status: RequiredDocument['status'], fileName?: string, fileUrl?: string) => {
    if (!activeCandidate) return;
    const updated = updateDocumentStatus(activeCandidate.id, docId, status, fileUrl, fileName);
    setCandidates(getCandidates());
    if (inspectCandidate && inspectCandidate.id === activeCandidate.id) {
      setInspectCandidate(updated);
    }
  };

  const handleUpdateStatus = async (candidateId: string, status: OnboardingStatus) => {
    const cand = candidates.find(c => c.id === candidateId);
    if (!cand) return;
    const updated = { ...cand, status };
    await saveCandidate(updated);
    const refreshed = getCandidates();
    setCandidates(refreshed);
    if (inspectCandidate && inspectCandidate.id === candidateId) {
      setInspectCandidate(refreshed.find(c => c.id === candidateId) || updated);
    }
  };

  const handleVerifyDoc = (candidateId: string, docId: string, status: RequiredDocument['status']) => {
    updateDocumentStatus(candidateId, docId, status);
    const updatedList = getCandidates();
    setCandidates(updatedList);
    if (inspectCandidate && inspectCandidate.id === candidateId) {
      setInspectCandidate(updatedList.find(c => c.id === candidateId) || null);
    }
  };

  const handleUpdateSchedule = (candidateId: string, newSchedule: FirstDayScheduleItem[]) => {
    const updated = updateCandidateSchedule(candidateId, newSchedule);
    const updatedList = getCandidates();
    setCandidates(updatedList);
    if (inspectCandidate && inspectCandidate.id === candidateId) {
      setInspectCandidate(updated);
    }
  };

  const handleAddCandidate = async (candData: Omit<Candidate, 'id' | 'formData' | 'documents' | 'milestones' | 'schedule'>) => {
    try {
      setFirestoreError(null);
      const created = await addCandidate(candData);
      setCandidates(getCandidates());
      setNewlyAddedCandidate(created);

      // The moment HR adds a new candidate and clicks Save/Submit, immediately send "Your FieldAssist Account is Ready" email
      try {
        await dispatchCandidateEmail(created.id, 'account_ready', {
          forceResend: true,
          triggeredBy: 'hr_manual'
        });
        const updatedList = getCandidates();
        setCandidates(updatedList);
        const updatedCreated = updatedList.find(c => c.id === created.id);
        if (updatedCreated) {
          setNewlyAddedCandidate(updatedCreated);
        }
      } catch (err) {
        console.warn('Immediate credential email dispatch notice:', err);
      }
    } catch (err: any) {
      console.error('Failed to save candidate to Firestore:', err);
      setFirestoreError(`Failed to save candidate to Firestore: ${err?.message || 'Database write error'}. Please verify your Firestore connection.`);
    }
  };

  const handleSubmitHRQuery = (subject: string, message: string, recipientName = 'Twinkle Verma', recipientEmail = 'twinkle.verma@fieldassist.com') => {
    if (!activeCandidate) return;
    submitHRQuery({
      candidateId: activeCandidate.id,
      candidateName: activeCandidate.name,
      recipientName,
      recipientEmail,
      subject,
      message
    });
  };

  const handleNavigateToSection = (sectionId: string) => {
    if (sectionId === 'pre-onboarding-form') {
      setCandidateTab('form');
    } else if (sectionId === 'first-day-info') {
      setCandidateTab('overview');
    } else if (sectionId === 'onboarding-status') {
      setCandidateTab('tracker');
    } else if (sectionId === 'candidate-faqs') {
      setCandidateTab('faqs');
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  /**
   * Opens the candidate page in a new tab, the way the candidate receives it.
   * The candidate still signs in there with their access code, so an HR session
   * never reads a candidate record by itself.
   */
  /** Issues a fresh access code for a candidate, invalidating the previous one. */
  const handleRegenerateAccessCode = async (candidateId: string) => {
    const updated = await regenerateAccessCode(candidateId);
    if (!updated) return;
    setCandidates(getCandidates());
    if (inspectCandidate && inspectCandidate.id === candidateId) {
      setInspectCandidate(updated);
    }
  };

  const handleOpenCandidatePortal = (candidateId: string) => {
    const target = candidates.find(c => c.id === candidateId);
    const accessCode = (target?.accessCode || target?.id || '').trim();
    if (!accessCode) return;
    window.open(getCandidateAccessUrl(accessCode), '_blank', 'noopener,noreferrer');
  };

  const handleSaveLocation = (loc: JoiningLocation) => {
    saveLocation(loc);
    const updatedLocations = getLocations();
    setLocations(updatedLocations);
    setCandidates(getCandidates()); // Refresh candidates enriched with updated locations
  };

  const handleDeleteLocation = (locId: string) => {
    deleteLocation(locId);
    const updatedLocations = getLocations();
    setLocations(updatedLocations);
    setCandidates(getCandidates());
  };

  const handleOpenAddLocation = () => {
    setEditingLocation(null);
    setIsLocationModalOpen(true);
  };

  const handleOpenEditLocation = (loc: JoiningLocation) => {
    setEditingLocation(loc);
    setIsLocationModalOpen(true);
  };

  const handleReassignLocation = (candidateId: string, locationId: string) => {
    const loc = locations.find(l => l.id === locationId);
    if (!loc) return;

    const candidateToUpdate = candidates.find(c => c.id === candidateId);
    if (!candidateToUpdate) return;

    const updated: Candidate = {
      ...candidateToUpdate,
      locationId: loc.id,
      officeCity: loc.city,
      officeCountry: loc.country,
      officeAddress: loc.officeAddress,
      reportingTime: loc.reportingTime,
      timeZone: loc.timeZone,
      googleMapsUrl: loc.googleMapsUrl,
      dressCode: loc.dressCode,
      lunchInfo: loc.lunchInfo,
      firstDayInstructions: loc.firstDayInstructions,
      joiningLocation: loc,
      hrbp: candidateToUpdate.hrbp || getHRBPForDepartment(candidateToUpdate.department)
    };

    saveCandidate(updated);
    const refreshed = getCandidates();
    setCandidates(refreshed);
    if (inspectCandidate && inspectCandidate.id === candidateId) {
      setInspectCandidate(refreshed.find(c => c.id === candidateId) || updated);
    }
  };

  const handleDeleteCandidate = (candidateId: string) => {
    deleteCandidate(candidateId);
    const refreshed = getCandidates();
    setCandidates(refreshed);
    if (inspectCandidate && inspectCandidate.id === candidateId) {
      setInspectCandidate(null);
    }
    if (activeCandidateId === candidateId && refreshed.length > 0) {
      setActiveCandidateIdState(refreshed[0].id);
      setActiveCandidateId(refreshed[0].id);
    }
  };

  const handleSaveCandidateCoreDetails = async (candidateId: string, updates: CandidateCoreDetailsUpdate) => {
    const updated = await updateCandidateCoreDetails(candidateId, updates);
    const refreshed = getCandidates();
    setCandidates(refreshed);
    if (inspectCandidate && inspectCandidate.id === candidateId) {
      setInspectCandidate(refreshed.find(c => c.id === candidateId) || updated);
    }
    if (activeCandidateId === candidateId) {
      setActiveCandidateIdState(updated.id);
    }
  };

  return (
    <div className={`min-h-screen flex flex-col font-['Plus_Jakarta_Sans',sans-serif] ${activeView === 'candidate' ? 'candidate-theme bg-[#f3f6fd] text-slate-900' : 'bg-slate-50 text-slate-900'}`}>
      
      {/* Top Header */}
      {(activeView === 'candidate' || isHRAuthenticated) && (
      <Header
        activeView={activeView}
        candidates={candidates}
        activeCandidateId={activeCandidateId}
        onSelectCandidate={handleSelectCandidate}
        isCandidateLoggedIn={isCandidateLoggedIn}
        onLogoutCandidate={handleCandidateLogout}
        onOpenCandidateLogin={() => setIsCandidateLoginModalOpen(true)}
        isHRAuthenticated={isHRAuthenticated}
        onLogoutHR={handleExitHR}
        hrEmail={hrEmail || undefined}
      />
      )}

      {/* A candidate's save that never left the browser has to be visible, not silent. */}
      {activeView === 'candidate' && isCandidateLoggedIn && <SaveStatusBanner />}

      {/* Main Container */}
      {/* The admin sign-in page owns the whole screen; the candidate shell is not rendered behind it. */}
      {!(activeView === 'hr' && !isHRAuthenticated) && (
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
        
        {/* CANDIDATE PORTAL EXPERIENCE */}
        {activeView === 'candidate' && !activeCandidate && isCandidateLoggedIn && (
          <div className="flex-1 flex items-center justify-center px-4 py-16">
            <div className="max-w-md text-center bg-white border border-slate-200 rounded-2xl p-8 shadow-sm">
              <p className="text-base font-bold text-slate-900">Your profile could not be opened.</p>
              <p className="text-sm text-slate-600 mt-2">Your code was accepted, but the profile did not load on this device. Try again, and if it repeats, write to HR.</p>
              <button
                onClick={handleCandidateLogout}
                className="mt-5 px-4 py-2.5 rounded-xl bg-purple-700 hover:bg-purple-800 text-white text-xs font-bold transition cursor-pointer"
              >
                Try again
              </button>
            </div>
          </div>
        )}

        {activeView === 'candidate' && activeCandidate && (() => {
          const accessInfo = getCandidateAccessInfo(activeCandidate.joiningDate);

          // After Day 3 post-joining: show transition message only
          if (accessInfo.isExpired) {
            return (
              <PostOnboardingTransitionView
                candidate={activeCandidate}
                onLogout={handleCandidateLogout}
              />
            );
          }

          return (
            <div className="space-y-6 animate-fadeIn">
              {/* Welcome Hero Banner */}
              <WelcomeBanner
                candidate={activeCandidate}
                onNavigateToSection={handleNavigateToSection}
              />

              {/* Candidate Portal Tab Navigation Bar */}
              <div className="bg-white rounded-2xl p-1.5 border border-slate-200/80 shadow-xs flex items-center justify-between overflow-x-auto scrollbar-none select-none">
                <div className="flex items-center gap-1 w-full overflow-x-auto scrollbar-none">
                  {[
                    {
                      id: 'overview' as const,
                      elementId: 'tab-first-day-overview',
                      label: 'First-Day Info',
                      icon: Calendar,
                      hasBadge: false,
                    },
                    {
                      id: 'form' as const,
                      elementId: 'tab-pre-onboarding-form',
                      label: 'Pre-Onboarding Form',
                      icon: ClipboardList,
                      hasBadge: (activeCandidate.formData?.completionPercentage ?? 0) < 100 && activeCandidate.formStatus !== 'Completed' && activeCandidate.formStatus !== 'Verified',
                    },
                    {
                      id: 'tracker' as const,
                      elementId: 'tab-onboarding-tracker',
                      label: 'Status Checklist',
                      icon: CheckCircle2,
                      hasBadge: false,
                    },
                    {
                      id: 'faqs' as const,
                      elementId: 'tab-faqs',
                      label: 'FAQs & Help',
                      icon: HelpCircle,
                      hasBadge: false,
                    },
                  ].map((tab) => {
                    const isActive = candidateTab === tab.id;
                    const Icon = tab.icon;
                    return (
                      <button
                        key={tab.id}
                        id={tab.elementId}
                        type="button"
                        onClick={() => setCandidateTab(tab.id)}
                        className={`shrink-0 py-2.5 px-3.5 rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 cursor-pointer select-none whitespace-nowrap outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-600 ${
                          isActive
                            ? 'bg-purple-700 text-white shadow-xs'
                            : 'bg-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                        }`}
                      >
                        <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-white' : 'text-slate-500'}`} />
                        <span className="select-none whitespace-nowrap">{tab.label}</span>
                        {tab.hasBadge && (
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              isActive ? 'bg-amber-300' : 'bg-amber-500 animate-pulse'
                            }`}
                            title="Form In Progress"
                            aria-label="Form In Progress"
                          />
                        )}
                        {tab.id === 'form' && (activeCandidate.formData?.completionPercentage ?? 0) < 100 && activeCandidate.formStatus !== 'Completed' && activeCandidate.formStatus !== 'Verified' && (
                          <span
                            className="animate-hand-point text-xs select-none shrink-0 filter drop-shadow-xs"
                            title="Action Required: Please complete your pre-onboarding form"
                            aria-label="Action required: complete form"
                          >
                            👉
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Active Tab Content */}
              {candidateTab === 'overview' && (
                <FirstDayInfo
                  candidate={activeCandidate}
                  onOpenContactHR={() => setIsContactHROpen(true)}
                />
              )}

              {candidateTab === 'form' && (
                <PreOnboardingForm
                  key={activeCandidate.id}
                  candidate={activeCandidate}
                  onSaveForm={handleSaveForm}
                  onUploadDoc={handleUploadDoc}
                  isReadOnly={accessInfo.isGracePeriod}
                />
              )}

              {candidateTab === 'tracker' && (
                <OnboardingStatusTracker candidate={activeCandidate} />
              )}

              {candidateTab === 'faqs' && (
                <CandidateFAQ
                  faqs={faqs}
                  candidate={activeCandidate}
                  onOpenContactHR={() => setIsContactHROpen(true)}
                />
              )}

            </div>
          );
        })()}

        {/* HR DASHBOARD EXPERIENCE */}
        {activeView === 'hr' && isHRAuthenticated && (
          <HRDashboard
            candidates={candidates}
            locations={locations}
            hrEmail={hrEmail || undefined}
            firestoreError={firestoreError}
            onClearFirestoreError={() => setFirestoreError(null)}
            onSelectCandidateToInspect={setInspectCandidate}
            onOpenAddModal={() => setIsAddCandidateOpen(true)}
            onOpenLocationManager={() => setIsLocationManagerOpen(true)}
            onSwitchToCandidateView={handleOpenCandidatePortal}
            onRegenerateAccessCode={handleRegenerateAccessCode}
            onSendReminder={(name, email) => {
              setCandidates(getCandidates());
            }}
            onCandidateUpdated={() => {
              setCandidates(getCandidates());
            }}
            onDeleteCandidate={handleDeleteCandidate}
            onOpenEditCandidate={setCandidateToEdit}
          />
        )}

      </main>
      )}

      {/* Modals */}
      {/* Candidate login belongs to the candidate page only */}
      <CandidateLoginModal
        isOpen={activeView === 'candidate' && isCandidateLoginModalOpen}
        onLogin={handleCandidateLogin}
        candidates={candidates}
        initialCode={unmatchedUrlCode}
      />

      {isFormReminderOpen && activeCandidate && (
        <FormReminderModal
          candidate={activeCandidate}
          onOpenForm={() => {
            setIsFormReminderOpen(false);
            handleNavigateToSection('pre-onboarding-form');
            setActiveView('candidate');
          }}
          onDismiss={() => setIsFormReminderOpen(false)}
        />
      )}

      {/* Admin login is its own page: shown on /admin, and only until the session is valid */}
      <HRAuthModal
        variant="page"
        isOpen={activeView === 'hr' && !isHRAuthenticated}
        onClose={handleHRAuthClose}
        onSuccess={handleHRAuthSuccess}
      />

      <AddedCandidateSuccessModal
        candidate={newlyAddedCandidate}
        isOpen={Boolean(newlyAddedCandidate)}
        onClose={() => setNewlyAddedCandidate(null)}
        onOpenCandidatePortal={(candidateId) => {
          handleOpenCandidatePortal(candidateId);
        }}
      />

      {activeCandidate && (
        <ContactHRModal
          candidate={activeCandidate}
          isOpen={isContactHROpen}
          onClose={() => setIsContactHROpen(false)}
          onSubmitQuery={handleSubmitHRQuery}
        />
      )}

      <AddCandidateModal
        isOpen={isAddCandidateOpen}
        onClose={() => setIsAddCandidateOpen(false)}
        onAddCandidate={handleAddCandidate}
        locations={locations}
        onOpenAddLocationModal={handleOpenAddLocation}
      />

      <LocationManagerModal
        isOpen={isLocationManagerOpen}
        onClose={() => setIsLocationManagerOpen(false)}
        locations={locations}
        onOpenAddLocation={handleOpenAddLocation}
        onOpenEditLocation={handleOpenEditLocation}
        onDeleteLocation={handleDeleteLocation}
      />

      <LocationModal
        isOpen={isLocationModalOpen}
        onClose={() => setIsLocationModalOpen(false)}
        onSaveLocation={handleSaveLocation}
        onDeleteLocation={handleDeleteLocation}
        initialLocation={editingLocation}
      />

      <CandidateDetailModal
        candidate={inspectCandidate}
        locations={locations}
        isOpen={Boolean(inspectCandidate)}
        onClose={() => setInspectCandidate(null)}
        onUpdateStatus={handleUpdateStatus}
        onReassignLocation={handleReassignLocation}
        onVerifyDoc={handleVerifyDoc}
        onSwitchToCandidateView={handleOpenCandidatePortal}
        onUpdateSchedule={handleUpdateSchedule}
        onDeleteCandidate={handleDeleteCandidate}
        onEditCandidate={setCandidateToEdit}
      />

      <EditCandidateModal
        candidate={candidateToEdit}
        isOpen={Boolean(candidateToEdit)}
        onClose={() => setCandidateToEdit(null)}
        locations={locations}
        onOpenAddLocationModal={handleOpenAddLocation}
        onSave={handleSaveCandidateCoreDetails}
      />

      {/* Footer */}
      <footer className="bg-white border-t border-slate-200 py-6 text-center text-xs text-slate-500 mt-auto">
        <div className="max-w-7xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="font-extrabold text-purple-800">FieldAssist</span>
            <span>• Pre-Onboarding Platform</span>
          </div>
          <p>© 2026 FieldAssist. All rights reserved. Designed for seamless employee joining experience.</p>
        </div>
      </footer>

    </div>
  );
}
