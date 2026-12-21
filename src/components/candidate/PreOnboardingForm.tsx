import React, { useState, useEffect, useRef } from 'react';
import {
  ClipboardList, CheckCircle2, AlertCircle, Save, Send, Upload, FileText, Lock, Sparkles, Check,
  ChevronLeft, ChevronRight, User, Heart, PhoneCall, GraduationCap, Briefcase, FileCheck, Calendar,
  ShieldCheck, Image, Camera, UserCheck, Eye, Trash2, ArrowRight, Mail, Landmark, Building2, CreditCard,
  Users, Baby, HeartHandshake, RefreshCw, Download
} from 'lucide-react';
import { Candidate, CandidateFormData } from '../../types';
import { uploadDocumentToFirebaseStorage } from '../../lib/firebase';
import { DOCUMENT_UPLOADS_ENABLED } from '../../config/features';
import { syncDocumentAndCandidate, syncCandidateToGoogleSheets, getGoogleSheetsConfig } from '../../services/googleSheetsSync';
import { buildSpouseKidsString } from '../../services/sheetsDataFormatters';
import { toTitleCase } from '../../utils/textUtils';
import { getCandidateAccessInfo, formatJoiningDate } from '../../utils/dateUtils';
import { isPersistenceFailing, subscribePersistence } from '../../services/persistenceStatus';

interface PreOnboardingFormProps {
  candidate: Candidate;
  onSaveForm: (formData: Partial<CandidateFormData>, isSubmit: boolean) => void;
  onUploadDoc: (docId: string, status: 'Uploaded' | 'Verified', fileName?: string, fileUrl?: string) => void;
  isReadOnly?: boolean;
}

type DocumentUrlKey =
  | 'aadhaarDocUrl'
  | 'panDocUrl'
  | 'professionalPhotoUrl'
  | 'casualPhotoUrl';

type DocumentNameKey =
  | 'aadhaarDocName'
  | 'panDocName'
  | 'professionalPhotoName'
  | 'casualPhotoName';

interface DocConfirmAction {
  type: 'replace' | 'remove';
  fieldUrlKey: DocumentUrlKey;
  fieldNameKey: DocumentNameKey;
  docTitle: string;
  acceptTypes: string;
}

// Helper to resolve document URL & name from either formData or documents array
const getCandidateDoc = (cand: Candidate, type: 'aadhaar' | 'pan' | 'pro' | 'casual'): { url: string; name: string } => {
  if (type === 'aadhaar') {
    if (cand.formData?.aadhaarDocUrl) return { url: cand.formData.aadhaarDocUrl, name: cand.formData.aadhaarDocName || 'aadhaar_card.pdf' };
    const doc = cand.documents?.find(d => d.name.toLowerCase().includes('aadhaar') || d.id === 'doc-aadhaar');
    if (doc?.fileUrl) return { url: doc.fileUrl, name: doc.name || 'aadhaar_card.pdf' };
  } else if (type === 'pan') {
    if (cand.formData?.panDocUrl) return { url: cand.formData.panDocUrl, name: cand.formData.panDocName || 'pan_card.pdf' };
    const doc = cand.documents?.find(d => d.name.toLowerCase().includes('pan') || d.id === 'doc-pan');
    if (doc?.fileUrl) return { url: doc.fileUrl, name: doc.name || 'pan_card.pdf' };
  } else if (type === 'pro') {
    if (cand.formData?.professionalPhotoUrl) return { url: cand.formData.professionalPhotoUrl, name: cand.formData.professionalPhotoName || 'professional_photo.jpg' };
    const doc = cand.documents?.find(d => d.name.toLowerCase().includes('professional') || d.id === 'doc-photo-pro');
    if (doc?.fileUrl) return { url: doc.fileUrl, name: doc.name || 'professional_photo.jpg' };
  } else if (type === 'casual') {
    if (cand.formData?.casualPhotoUrl) return { url: cand.formData.casualPhotoUrl, name: cand.formData.casualPhotoName || 'casual_photo.jpg' };
    const doc = cand.documents?.find(d => d.name.toLowerCase().includes('casual') || d.id === 'doc-photo-casual');
    if (doc?.fileUrl) return { url: doc.fileUrl, name: doc.name || 'casual_photo.jpg' };
  }
  return { url: '', name: '' };
};

export const PreOnboardingForm: React.FC<PreOnboardingFormProps> = ({
  candidate,
  onSaveForm,
  onUploadDoc,
  isReadOnly = false
}) => {
  // Read-only lock is controlled strictly by isReadOnly prop (set by parent during the 3-day post-joining grace period)
  const isLockedReadOnly = Boolean(isReadOnly);

  const [currentSection, setCurrentSection] = useState<number>(1);

  const handleSectionChange = (sectionNum: number) => {
    setCurrentSection(sectionNum);
    setTimeout(() => {
      const headerElem = document.getElementById('section-content-header');
      if (headerElem) {
        headerElem.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      } else {
        const formElem = document.getElementById('pre-onboarding-form');
        if (formElem) {
          formElem.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }
    }, 20);
  };

  const initAadhaar = getCandidateDoc(candidate, 'aadhaar');
  const initPan = getCandidateDoc(candidate, 'pan');
  const initPro = getCandidateDoc(candidate, 'pro');
  const initCasual = getCandidateDoc(candidate, 'casual');

  const [formData, setFormData] = useState<CandidateFormData>({
    ...candidate.formData,
    email: candidate.formData?.email || candidate.email,
    personalEmail: candidate.formData?.personalEmail || candidate.formData?.email || candidate.email,
    fullName: toTitleCase(candidate.formData?.fullName || candidate.name),
    fullNameAadhaar: toTitleCase(candidate.formData?.fullNameAadhaar || candidate.formData?.fullName || candidate.name),
    phone: candidate.formData?.phone || candidate.phone,
    joiningDate: candidate.formData?.joiningDate || candidate.joiningDate,
    tshirtSize: candidate.formData?.tshirtSize || 'L',
    maritalStatus: candidate.formData?.maritalStatus || 'Single',
    spouseName: candidate.formData?.spouseName || '',
    spouseDob: candidate.formData?.spouseDob || '',
    hasChildren: candidate.formData?.hasChildren || (candidate.formData?.child1Name ? 'Yes' : 'No'),
    child1Name: candidate.formData?.child1Name || '',
    child1Dob: candidate.formData?.child1Dob || '',
    child2Name: candidate.formData?.child2Name || '',
    child2Dob: candidate.formData?.child2Dob || '',
    childDetails: candidate.formData?.childDetails || '',
    pfOptIn: candidate.formData?.pfOptIn || 'Yes',
    currentCompany: candidate.formData?.currentCompany || candidate.currentCompany || '',
    previousCompany: candidate.formData?.previousCompany || '',
    previousDesignation: candidate.formData?.previousDesignation || '',
    totalWorkExperience: candidate.formData?.totalWorkExperience || '',
    lastWorkingDate: candidate.formData?.lastWorkingDate || '',
    uanNumber: candidate.formData?.uanNumber || '',
    isJoiningDateComfortable: candidate.formData?.isJoiningDateComfortable || 'Yes',
    declarationAccepted: candidate.formData?.declarationAccepted || false,
    aadhaarDocUrl: candidate.formData?.aadhaarDocUrl || initAadhaar.url,
    aadhaarDocName: candidate.formData?.aadhaarDocName || initAadhaar.name,
    panDocUrl: candidate.formData?.panDocUrl || initPan.url,
    panDocName: candidate.formData?.panDocName || initPan.name,
    professionalPhotoUrl: candidate.formData?.professionalPhotoUrl || initPro.url,
    professionalPhotoName: candidate.formData?.professionalPhotoName || initPro.name,
    casualPhotoUrl: candidate.formData?.casualPhotoUrl || initCasual.url,
    casualPhotoName: candidate.formData?.casualPhotoName || initCasual.name,
  });

  useEffect(() => {
    if (candidate) {
      const aInfo = getCandidateDoc(candidate, 'aadhaar');
      const pInfo = getCandidateDoc(candidate, 'pan');
      const proInfo = getCandidateDoc(candidate, 'pro');
      const casInfo = getCandidateDoc(candidate, 'casual');

      setFormData(prev => ({
        ...prev,
        ...candidate.formData,
        spouseName: candidate.formData?.spouseName || prev.spouseName,
        spouseDob: candidate.formData?.spouseDob || prev.spouseDob,
        hasChildren: candidate.formData?.hasChildren || prev.hasChildren,
        child1Name: candidate.formData?.child1Name || prev.child1Name,
        child1Dob: candidate.formData?.child1Dob || prev.child1Dob,
        child2Name: candidate.formData?.child2Name || prev.child2Name,
        child2Dob: candidate.formData?.child2Dob || prev.child2Dob,
        childDetails: candidate.formData?.childDetails || prev.childDetails,
        aadhaarDocUrl: candidate.formData?.aadhaarDocUrl || aInfo.url || prev.aadhaarDocUrl,
        aadhaarDocName: candidate.formData?.aadhaarDocName || aInfo.name || prev.aadhaarDocName,
        panDocUrl: candidate.formData?.panDocUrl || pInfo.url || prev.panDocUrl,
        panDocName: candidate.formData?.panDocName || pInfo.name || prev.panDocName,
        professionalPhotoUrl: candidate.formData?.professionalPhotoUrl || proInfo.url || prev.professionalPhotoUrl,
        professionalPhotoName: candidate.formData?.professionalPhotoName || proInfo.name || prev.professionalPhotoName,
        casualPhotoUrl: candidate.formData?.casualPhotoUrl || casInfo.url || prev.casualPhotoUrl,
        casualPhotoName: candidate.formData?.casualPhotoName || casInfo.name || prev.casualPhotoName,
      }));
    }
  }, [
    candidate.id,
    candidate.formData?.aadhaarDocUrl,
    candidate.formData?.panDocUrl,
    candidate.formData?.professionalPhotoUrl,
    candidate.formData?.casualPhotoUrl,
    candidate.documents
  ]);

  const [uploadingState, setUploadingState] = useState<Record<string, boolean>>({});
  const [uploadErrors, setUploadErrors] = useState<Record<string, string | null>>({});
  const [saveToast, setSaveToast] = useState<string | null>(null);

  // Whether the last save actually reached FieldAssist. The form must never claim a save
  // that only landed in this browser.
  const [saveFailing, setSaveFailing] = useState<boolean>(() => isPersistenceFailing(candidate.id));
  useEffect(
    () => subscribePersistence(() => setSaveFailing(isPersistenceFailing(candidate.id))),
    [candidate.id]
  );

  /** Says what really happened, once the save has had time to settle. */
  const announceSaveOutcome = (successMessage: string, failureMessage: string) => {
    setSaveToast(successMessage);
    setTimeout(() => {
      if (isPersistenceFailing(candidate.id)) setSaveToast(failureMessage);
      setTimeout(() => setSaveToast(null), 6000);
    }, 1200);
  };
  const [docActionModal, setDocActionModal] = useState<DocConfirmAction | null>(null);

  const aadhaarInputRef = useRef<HTMLInputElement>(null);
  const panInputRef = useRef<HTMLInputElement>(null);
  const proPhotoInputRef = useRef<HTMLInputElement>(null);
  const casualPhotoInputRef = useRef<HTMLInputElement>(null);

  const getFileInputRef = (key: DocumentUrlKey) => {
    switch (key) {
      case 'aadhaarDocUrl': return aadhaarInputRef;
      case 'panDocUrl': return panInputRef;
      case 'professionalPhotoUrl': return proPhotoInputRef;
      case 'casualPhotoUrl': return casualPhotoInputRef;
    }
  };

  // Validation helpers
  const isValidEmail = (email: string) => !email || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  const isValidAadhaar = (aadhaar: string) => !aadhaar || /^\d{12}$/.test(aadhaar.replace(/\s+/g, ''));
  const isValidPan = (pan: string) => !pan || /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(pan.toUpperCase());

  // Calculate dynamic completion percentage across required fields
  const calculateCompletion = (data: CandidateFormData): number => {
    const requiredFields = [
      Boolean(data.email && isValidEmail(data.email)),
      Boolean(data.fullNameAadhaar || data.fullName),
      Boolean(data.phone),
      Boolean(data.dob),
      Boolean(data.currentAddress),
      Boolean(data.permanentAddress),
      Boolean(data.tshirtSize),
      Boolean(data.maritalStatus),
      Boolean(data.passion),
      Boolean(data.hobbiesCommunity),
      Boolean(data.emergencyContactName),
      Boolean(data.emergencyContactRelation),
      Boolean(data.emergencyContactPhone),
      Boolean(data.highestQualification),
      Boolean(data.collegeUniversity),
      Boolean(data.yearOfPassing),
      Boolean(data.aadhaarNumber && isValidAadhaar(data.aadhaarNumber)),
      Boolean(data.panNumber && isValidPan(data.panNumber)),
      ...(DOCUMENT_UPLOADS_ENABLED ? [
        Boolean(data.aadhaarDocUrl || candidate.documents.find(d => d.name.toLowerCase().includes('aadhaar'))?.fileUrl),
        Boolean(data.panDocUrl || candidate.documents.find(d => d.name.toLowerCase().includes('pan'))?.fileUrl),
        Boolean(data.professionalPhotoUrl || candidate.documents.find(d => d.name.toLowerCase().includes('professional'))?.fileUrl),
        Boolean(data.casualPhotoUrl || candidate.documents.find(d => d.name.toLowerCase().includes('casual'))?.fileUrl)
      ] : []),
      Boolean(data.isJoiningDateComfortable),
      Boolean(data.declarationAccepted)
    ];

    const filled = requiredFields.filter(Boolean).length;
    return Math.round((filled / requiredFields.length) * 100);
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    if (isLockedReadOnly) return;
    const { name, value, type } = e.target;
    const val = type === 'checkbox' ? (e.target as HTMLInputElement).checked : value;

    setFormData(prev => {
      const updated: CandidateFormData = {
        ...prev,
        [name]: val
      };

      // Synchronize composite family/kids string dynamically
      if (['maritalStatus', 'spouseName', 'spouseDob', 'hasChildren', 'child1Name', 'child1Dob', 'child2Name', 'child2Dob'].includes(name)) {
        updated.childDetails = buildSpouseKidsString(updated);
      }

      updated.completionPercentage = calculateCompletion(updated);
      return updated;
    });
  };

  const handleCopyCurrentToPermanentAddress = () => {
    if (isLockedReadOnly) return;
    setFormData(prev => ({
      ...prev,
      permanentAddress: prev.currentAddress
    }));
    setSaveToast('Permanent address copied from Current address!');
    setTimeout(() => setSaveToast(null), 2500);
  };

  // Document File Upload Handler using Firebase Storage
  const handleFileUpload = async (
    fieldUrlKey: DocumentUrlKey,
    fieldNameKey: DocumentNameKey,
    docSearchTitle: string,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    if (isLockedReadOnly) return;
    if (!DOCUMENT_UPLOADS_ENABLED) {
      setUploadErrors(prev => ({
        ...prev,
        [fieldUrlKey]: 'Document uploads are paused. Your HR team will collect this document directly.'
      }));
      return;
    }
    const file = e.target.files?.[0];
    if (!file) return;

    const maxSizeBytes = 15 * 1024 * 1024; // 15MB limit
    if (file.size > maxSizeBytes) {
      setUploadErrors(prev => ({ ...prev, [fieldUrlKey]: 'File size exceeds 15MB limit. Please select a smaller document.' }));
      return;
    }

    setUploadingState(prev => ({ ...prev, [fieldUrlKey]: true }));
    setUploadErrors(prev => ({ ...prev, [fieldUrlKey]: null }));

    try {
      const { url, fileName } = await uploadDocumentToFirebaseStorage(candidate.id, docSearchTitle, file);

      const updated: CandidateFormData = {
        ...formData,
        [fieldUrlKey]: url,
        [fieldNameKey]: fileName,
      };
      updated.completionPercentage = calculateCompletion(updated);
      setFormData(updated);

      // Persist to local storage
      onSaveForm(updated, false);

      const matchedDoc = candidate.documents.find(d => 
        d.name.toLowerCase().includes(docSearchTitle.toLowerCase()) ||
        (fieldUrlKey === 'aadhaarDocUrl' && (d.name.toLowerCase().includes('aadhaar') || d.id === 'doc-aadhaar')) ||
        (fieldUrlKey === 'panDocUrl' && (d.name.toLowerCase().includes('pan') || d.id === 'doc-pan')) ||
        (fieldUrlKey === 'professionalPhotoUrl' && (d.name.toLowerCase().includes('professional') || d.id === 'doc-photo-pro')) ||
        (fieldUrlKey === 'casualPhotoUrl' && (d.name.toLowerCase().includes('casual') || d.id === 'doc-photo-casual'))
      );

      if (matchedDoc) {
        onUploadDoc(matchedDoc.id, 'Uploaded', fileName, url);
      } else {
        const fallbackId = `doc-${fieldUrlKey.replace('Url', '').toLowerCase()}`;
        onUploadDoc(fallbackId, 'Uploaded', fileName, url);
      }

      // Build enriched candidate record for Google Sheets synchronization
      const candidateForSync: Candidate = {
        ...candidate,
        name: candidate.name || updated.fullName || '',
        email: candidate.email || updated.personalEmail || candidate.formData?.personalEmail || '',
        aadhaarDocUrl: updated.aadhaarDocUrl || candidate.aadhaarDocUrl,
        panDocUrl: updated.panDocUrl || candidate.panDocUrl,
        photoDocUrl: updated.professionalPhotoUrl || candidate.photoDocUrl,
        formData: updated,
      };

      let docTypeKey = 'document';
      if (fieldUrlKey === 'aadhaarDocUrl') docTypeKey = 'aadhaar';
      else if (fieldUrlKey === 'panDocUrl') docTypeKey = 'pan';
      else if (fieldUrlKey === 'professionalPhotoUrl') docTypeKey = 'photo_pro';
      else if (fieldUrlKey === 'casualPhotoUrl') docTypeKey = 'photo_casual';
      else docTypeKey = String(fieldUrlKey).replace(/DocUrl|Url$/i, '').toLowerCase();

      let sheetSyncError: string | null = null;
      try {
        const syncRes = await syncDocumentAndCandidate(candidateForSync, docTypeKey, url, new Date().toISOString());
        if (!syncRes.success) {
          sheetSyncError = syncRes.errorMessage || 'Failed to update Google Sheets.';
        }
      } catch (sheetErr: any) {
        console.error('[Google Sheets Sync Exception on Upload]:', sheetErr);
        sheetSyncError = sheetErr?.message || 'Failed to update Google Sheets.';
      }

      if (sheetSyncError) {
        setUploadErrors(prev => ({
          ...prev,
          [fieldUrlKey]: `Document uploaded successfully, but Google Sheets sync failed: ${sheetSyncError}`
        }));
        setSaveToast(`Document uploaded successfully, but Google Sheets sync failed: ${sheetSyncError}`);
      } else {
        setSaveToast(`"${docSearchTitle}" uploaded and saved successfully.`);
      }
    } catch (err: any) {
      console.error('File upload error:', err);
      setUploadErrors(prev => ({ ...prev, [fieldUrlKey]: 'Failed to upload document. Please check connection and retry.' }));
    } finally {
      setUploadingState(prev => ({ ...prev, [fieldUrlKey]: false }));
      setTimeout(() => setSaveToast(null), 3500);
    }
  };

  const handleConfirmReplace = () => {
    if (isLockedReadOnly) return;
    if (!docActionModal) return;
    const targetKey = docActionModal.fieldUrlKey;
    const targetRef = getFileInputRef(targetKey);
    setDocActionModal(null);
    if (targetRef?.current) {
      targetRef.current.value = '';
      targetRef.current.click();
    }
  };

  const handleConfirmRemove = async () => {
    if (isLockedReadOnly) return;
    if (!docActionModal) return;
    const { fieldUrlKey, fieldNameKey, docTitle } = docActionModal;
    setDocActionModal(null);

    const updated: CandidateFormData = {
      ...formData,
      [fieldUrlKey]: '',
      [fieldNameKey]: '',
    };
    updated.completionPercentage = calculateCompletion(updated);
    setFormData(updated);
    onSaveForm(updated, false);

    const matchedDoc = candidate.documents.find(d => 
      d.name.toLowerCase().includes(docTitle.toLowerCase()) ||
      (fieldUrlKey === 'aadhaarDocUrl' && (d.name.toLowerCase().includes('aadhaar') || d.id === 'doc-aadhaar')) ||
      (fieldUrlKey === 'panDocUrl' && (d.name.toLowerCase().includes('pan') || d.id === 'doc-pan')) ||
      (fieldUrlKey === 'professionalPhotoUrl' && (d.name.toLowerCase().includes('professional') || d.id === 'doc-photo-pro')) ||
      (fieldUrlKey === 'casualPhotoUrl' && (d.name.toLowerCase().includes('casual') || d.id === 'doc-photo-casual'))
    );

    if (matchedDoc) {
      onUploadDoc(matchedDoc.id, 'Pending', '', '');
    } else {
      const fallbackId = `doc-${fieldUrlKey.replace('Url', '').toLowerCase()}`;
      onUploadDoc(fallbackId, 'Pending', '', '');
    }

    setSaveToast(`"${docTitle}" removed successfully.`);
    setTimeout(() => setSaveToast(null), 3000);
  };

  const handleSaveDraft = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (isLockedReadOnly) return;
    const updated = {
      ...formData,
      completionPercentage: calculateCompletion(formData)
    };
    onSaveForm(updated, false);
    announceSaveOutcome(
      'Form progress saved. You can return and complete remaining sections anytime.',
      'Your progress did NOT reach FieldAssist. It is only in this browser - keep this tab open and tell HR.'
    );
  };

  const handleSubmitFinal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLockedReadOnly) return;

    if (!formData.declarationAccepted) {
      alert('Please read and check the declaration agreement checkbox in Section 9 before final submission.');
      return;
    }

    if (!formData.email || !isValidEmail(formData.email)) {
      alert('Please enter a valid personal email address in Section 1 / Section 2.');
      return;
    }

    if (formData.aadhaarNumber && !isValidAadhaar(formData.aadhaarNumber)) {
      alert('Please enter a valid 12-digit Aadhaar Card number in Section 7.');
      return;
    }

    if (formData.panNumber && !isValidPan(formData.panNumber)) {
      alert('Please enter a valid 10-character PAN card number (e.g. ABCDE1234F) in Section 7.');
      return;
    }

    const candidateId = candidate.accessCode || candidate.id || 'N/A';
    const candidateEmail = formData.email || candidate.email || formData.personalEmail || '';

    // [1_FORM_SUBMIT]
    console.log(`[1_FORM_SUBMIT] Candidate ID: ${candidateId}, Email: ${candidateEmail}, Action: Pre-Onboarding Form Final Submit Initiated`);

    const updated: CandidateFormData = {
      ...formData,
      isSubmitted: true,
      submittedAt: new Date().toISOString(),
      completionPercentage: 100
    };

    setFormData(updated);

    // Save candidate to local store & Firestore
    onSaveForm(updated, true);

    // [2_CANDIDATE_SAVED]
    console.log(`[2_CANDIDATE_SAVED] Candidate ID: ${candidateId}, Email: ${candidateEmail}, Result: Form data saved to Candidate Store & Firestore`);

    // Prepare candidate object for Google Sheets synchronization
    const candidateToSync: Candidate = {
      ...candidate,
      name: updated.fullName || candidate.name,
      email: updated.email || updated.personalEmail || candidate.email,
      phone: updated.phone || candidate.phone,
      formStatus: 'Submitted',
      status: (candidate.status === 'Form Pending' || candidate.status === 'Offer Accepted') ? 'Under Review' : candidate.status,
      aadhaarDocUrl: updated.aadhaarDocUrl || candidate.aadhaarDocUrl,
      panDocUrl: updated.panDocUrl || candidate.panDocUrl,
      photoDocUrl: updated.professionalPhotoUrl || candidate.photoDocUrl,
      formData: updated,
    };

    // [3_SHEETS_SYNC_CALLED]
    console.log(`[3_SHEETS_SYNC_CALLED] Candidate ID: ${candidateId}, Email: ${candidateEmail}, Action: Triggering Google Sheets Sync for Candidate Master, Details & Documents, and Personal & Interests`);

    try {
      const syncResult = await syncCandidateToGoogleSheets(candidateToSync);
      // [6_SHEET_SYNC_COMPLETE]
      console.log(`[6_SHEET_SYNC_COMPLETE] Candidate ID: ${candidateId}, Email: ${candidateEmail}, Result: ${syncResult.success ? 'Success' : 'Failed'} - ${syncResult.errorMessage || 'All 3 sheets updated successfully'}`);
    } catch (syncErr: any) {
      console.error(`[6_SHEET_SYNC_COMPLETE] Candidate ID: ${candidateId}, Email: ${candidateEmail}, Error: ${syncErr?.message || syncErr}`);
    }

    setSaveToast('Pre-Onboarding Form officially submitted to FieldAssist HR!');
    setTimeout(() => {
      if (isPersistenceFailing(candidate.id)) {
        setSaveToast('Your form did NOT reach FieldAssist. It is only in this browser - keep this tab open and tell HR.');
      }
      setTimeout(() => setSaveToast(null), 6000);
    }, 1500);
  };

  const sections = [
    { num: 1, title: 'Welcome', icon: Sparkles },
    { num: 2, title: 'Personal Details', icon: User },
    { num: 3, title: 'Get to Know You', icon: Heart },
    { num: 4, title: 'Emergency Contact', icon: PhoneCall },
    { num: 5, title: 'Education', icon: GraduationCap },
    { num: 6, title: 'Employment Details', icon: Briefcase },
    { num: 7, title: 'Identity Details', icon: Camera },
    { num: 8, title: 'Joining Info', icon: Calendar },
    { num: 9, title: 'Declaration', icon: ShieldCheck }
  ];

  return (
    <div id="pre-onboarding-form" className="bg-white rounded-3xl border border-slate-200/90 shadow-sm overflow-hidden">
      
      {/* Header Banner & Section Progress Tracker */}
      <div className="bg-gradient-to-r from-purple-950 via-indigo-900 to-purple-900 p-6 text-white relative overflow-hidden">
        <div className="absolute top-0 right-0 w-64 h-64 bg-purple-500/10 rounded-full blur-3xl pointer-events-none" />
        
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 relative z-10">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-white/10 backdrop-blur-md rounded-2xl border border-white/20 text-purple-200 shadow-md">
              <ClipboardList className="w-6 h-6" />
            </div>
            <div>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-purple-500/30 text-purple-200 border border-purple-400/30 mb-1">
                <Sparkles className="w-3 h-3 text-purple-300" />
                FieldAssist Pre-Onboarding Form
              </span>
              <h2 className="text-2xl font-black text-white tracking-tight">
                Pre-Onboarding Information Portal
              </h2>
              <p className="text-xs text-purple-200 mt-0.5">
                Complete all 9 sections for HR verification & statutory setup.
              </p>
            </div>
          </div>

          {/* Section Indicator Badge */}
          <div className="bg-white/10 backdrop-blur-md p-4 rounded-2xl border border-white/20 min-w-[220px]">
            <div className="flex items-center justify-between text-xs font-bold mb-1.5">
              <span className="text-purple-200 font-extrabold">Section {currentSection} of 9</span>
              <span className="text-white font-mono">{formData.completionPercentage}% Done</span>
            </div>
            <div className="w-full bg-purple-950/60 h-2.5 rounded-full overflow-hidden p-0.5 border border-purple-400/20">
              <div
                className="bg-gradient-to-r from-purple-400 to-indigo-300 h-full rounded-full transition-all duration-500"
                style={{ width: `${formData.completionPercentage}%` }}
              />
            </div>
            {formData.isSubmitted ? (
              <span className="text-[11px] font-bold text-emerald-300 flex items-center gap-1 mt-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" /> Form Officially Submitted
              </span>
            ) : saveFailing ? (
              <span className="text-[10px] font-bold text-rose-300 mt-1 flex items-center gap-1">
                <AlertCircle className="w-3 h-3 text-rose-300" /> Not saved to FieldAssist yet - keep this tab open
              </span>
            ) : (
              <span className="text-[10px] text-purple-200 mt-1 block">
                Progress saved automatically
              </span>
            )}
          </div>
        </div>

        {/* Section Navigation Tabs */}
        <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-1.5 mt-6 pt-4 border-t border-purple-800/60">
          {sections.map((sec) => {
            const isActive = currentSection === sec.num;
            return (
              <button
                key={sec.num}
                id={`tab-section-${sec.num}`}
                type="button"
                onClick={() => handleSectionChange(sec.num)}
                className={`p-2 rounded-xl text-left transition flex items-center gap-1.5 cursor-pointer ${
                  isActive
                    ? 'bg-white text-purple-950 font-bold shadow-md'
                    : 'bg-white/10 hover:bg-white/20 text-purple-200 text-xs font-semibold'
                }`}
              >
                <span className={`w-5 h-5 rounded-full text-[10px] flex items-center justify-center font-bold shrink-0 ${
                  isActive ? 'bg-purple-900 text-white' : 'bg-purple-800/80 text-purple-200'
                }`}>
                  {sec.num}
                </span>
                <span className="text-[10px] truncate">{sec.title}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Save Notification Toast */}
      {saveToast && (
        <div className="bg-emerald-600 text-white text-xs font-bold px-6 py-3 flex items-center justify-between transition animate-fadeIn shadow-inner">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4" />
            <span>{saveToast}</span>
          </div>
          <button onClick={() => setSaveToast(null)} className="text-white/80 hover:text-white font-bold cursor-pointer">
            ✕
          </button>
        </div>
      )}

      {/* Submitted Status Banner */}
      {formData.isSubmitted && !isLockedReadOnly && (
        <div className="m-6 p-4 bg-emerald-50 border border-emerald-200 rounded-2xl flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-emerald-600 text-white rounded-xl shadow-xs">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <div>
              <h4 className="font-bold text-emerald-950 text-sm">Form Completed & Submitted to HR</h4>
              <p className="text-xs text-emerald-800 mt-0.5">
                Submitted on {formData.submittedAt ? new Date(formData.submittedAt).toLocaleDateString() : 'recently'}.
                {DOCUMENT_UPLOADS_ENABLED
                  ? ' Your details and uploaded documents are saved with your record.'
                  : ' Your details are saved. HR will collect your Aadhaar, PAN and photos directly.'}
              </p>
            </div>
          </div>
          <span className="text-xs font-extrabold text-emerald-800 bg-emerald-100 px-3 py-1.5 rounded-xl border border-emerald-300 shrink-0">
            Status: Submitted
          </span>
        </div>
      )}

      {/* Read-Only Grace Period / Post-Joining Banner */}
      {isLockedReadOnly && (
        <div className="m-6 p-4 sm:p-5 bg-amber-50/90 border-2 border-amber-300 rounded-2xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-xs">
          <div className="flex items-start gap-3.5">
            <div className="p-2.5 bg-amber-600 text-white rounded-xl shadow-xs shrink-0 mt-0.5 sm:mt-0">
              <Lock className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h4 className="font-black text-amber-950 text-sm">
                  Pre-Onboarding Form Locked (Read-Only Mode)
                </h4>
                <span className="text-[10px] font-extrabold uppercase px-2.5 py-0.5 bg-amber-200 text-amber-900 rounded-full border border-amber-300">
                  Active Team Member
                </span>
              </div>
              <p className="text-xs text-amber-800 mt-1 leading-relaxed font-medium max-w-2xl">
                Since your Date of Joining ({formatJoiningDate(candidate.joiningDate)}) has commenced, your pre-onboarding form is now locked to preserve verified records for HR, Payroll, and BGV. You can freely review all submitted details and view or download your attached documents across all sections below.
              </p>
            </div>
          </div>
          <div className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 bg-amber-100 border border-amber-300 rounded-xl text-xs font-bold text-amber-900">
            <ShieldCheck className="w-4 h-4 text-amber-700" />
            <span>Editing Disabled</span>
          </div>
        </div>
      )}

      {/* Main Form Content */}
      <form onSubmit={handleSubmitFinal} className="p-6 sm:p-8">

        {/* SECTION 1: Welcome */}
        {currentSection === 1 && (
          <div className="space-y-6 animate-fadeIn">
            <div id="section-content-header" className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
                  <Sparkles className="w-5 h-5 text-purple-700" />
                  SECTION 1 — Welcome
                </h3>
                <p className="text-sm font-medium text-slate-600 mt-1">FieldAssist Pre-Onboarding Form</p>
              </div>
              <span className="text-xs font-bold text-purple-800 bg-purple-50 px-3 py-1 rounded-full border border-purple-200">
                1 of 9
              </span>
            </div>

            <div className="bg-purple-50/70 border border-purple-200/80 p-6 rounded-2xl space-y-4">
              <div className="flex items-start gap-4">
                <div className="p-3 bg-purple-700 text-white rounded-2xl shrink-0 shadow-md">
                  <ClipboardList className="w-6 h-6" />
                </div>
                <div>
                  <h4 className="text-base font-extrabold text-purple-950">Welcome to FieldAssist!</h4>
                  <p className="text-sm text-purple-900/90 mt-1.5 leading-relaxed font-normal">
                    We are thrilled to welcome you to our team. Please take a few minutes to complete this pre-onboarding form. This helps us ensure a seamless joining experience, prepare your IT credentials, verify statutory records, and finalize your Day 1 schedule.
                  </p>
                </div>
              </div>

              <div className="pt-3 border-t border-purple-200/60 max-w-md">
                <label className="block text-xs font-bold text-slate-800 mb-1.5">
                  Confirm Your Personal Email Address *
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-purple-600 absolute left-3.5 top-3" />
                  <input
                    type="email"
                    name="email"
                    value={formData.email || ''}
                    onChange={(e) => {
                      handleChange(e);
                      setFormData(prev => ({ ...prev, personalEmail: e.target.value }));
                    }}
                    placeholder="e.g. rahul.sharma@example.com"
                    className={`w-full text-xs pl-10 pr-3.5 py-2.5 border rounded-xl focus:outline-none focus:ring-2 font-medium ${
                      formData.email && !isValidEmail(formData.email)
                        ? 'border-rose-400 bg-rose-50/50 focus:ring-rose-500/30'
                        : 'border-slate-300 focus:ring-purple-600/30 focus:border-purple-600 bg-white'
                    }`}
                    required
                  />
                </div>
                {formData.email && !isValidEmail(formData.email) && (
                  <p className="text-[10px] text-rose-600 mt-1 font-semibold">Please enter a valid email address</p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* SECTION 2: Personal Details */}
        {currentSection === 2 && (
          <div className="space-y-6 animate-fadeIn">
            <div id="section-content-header" className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
                  <User className="w-5 h-5 text-purple-700" />
                  SECTION 2 — Personal Details
                </h3>
                <p className="text-sm font-medium text-slate-600 mt-1">Provide your legal identity, contact info, and sizing preferences.</p>
              </div>
              <span className="text-xs font-bold text-purple-800 bg-purple-50 px-3 py-1 rounded-full border border-purple-200">
                2 of 9
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Full Name (As per Aadhaar Card) *</label>
                <input
                  type="text"
                  name="fullNameAadhaar"
                  value={formData.fullNameAadhaar || formData.fullName || ''}
                  onChange={(e) => {
                    handleChange(e);
                    setFormData(prev => ({ ...prev, fullName: e.target.value }));
                  }}
                  placeholder="e.g. Rahul Sharma"
                  className="w-full text-xs px-3.5 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600/30 focus:border-purple-600 font-medium"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Personal Email ID *</label>
                <input
                  type="email"
                  name="personalEmail"
                  value={formData.personalEmail || formData.email || ''}
                  onChange={(e) => {
                    handleChange(e);
                    setFormData(prev => ({ ...prev, email: e.target.value, personalEmail: e.target.value }));
                  }}
                  placeholder="e.g. rahul.sharma@example.com"
                  className="w-full text-xs px-3.5 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600/30 focus:border-purple-600 font-medium"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Mobile Number *</label>
                <input
                  type="tel"
                  name="phone"
                  value={formData.phone || ''}
                  onChange={handleChange}
                  placeholder="+91 98765 43210"
                  className="w-full text-xs px-3.5 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600/30 focus:border-purple-600 font-medium"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Date of Birth *</label>
                <input
                  type="date"
                  name="dob"
                  value={formData.dob || ''}
                  onChange={handleChange}
                  className="w-full text-xs px-3.5 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600/30 focus:border-purple-600 font-medium"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">LinkedIn Profile URL / ID</label>
                <input
                  type="text"
                  name="linkedinUrl"
                  value={formData.linkedinUrl || ''}
                  onChange={handleChange}
                  placeholder="e.g. linkedin.com/in/rahulsharma"
                  className="w-full text-xs px-3.5 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600/30 focus:border-purple-600 font-medium"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">T-Shirt Size *</label>
                <select
                  name="tshirtSize"
                  value={formData.tshirtSize || 'L'}
                  onChange={handleChange}
                  className="w-full text-xs px-3.5 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600/30 focus:border-purple-600 font-bold"
                  required
                >
                  <option value="XS">XS</option>
                  <option value="S">S</option>
                  <option value="M">M</option>
                  <option value="L">L</option>
                  <option value="XL">XL</option>
                  <option value="XXL">XXL</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-slate-700 mb-1.5">What's one hobby or community activity you'd love to make time for?</label>
                <textarea
                  name="hobbyCommunity"
                  value={formData.hobbyCommunity || ''}
                  onChange={handleChange}
                  rows={2}
                  placeholder="A hobby, a club, a community you would like to be part of"
                  className="w-full text-xs px-3.5 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600/30 focus:border-purple-600 font-medium"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-slate-700 mb-1.5">What's one thing you're passionate about and could talk about for hours?</label>
                <textarea
                  name="passionTopic"
                  value={formData.passionTopic || ''}
                  onChange={handleChange}
                  rows={2}
                  placeholder="Anything you love talking about"
                  className="w-full text-xs px-3.5 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600/30 focus:border-purple-600 font-medium"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Marital Status *</label>
                <select
                  name="maritalStatus"
                  value={formData.maritalStatus || 'Single'}
                  onChange={handleChange}
                  className="w-full text-xs px-3.5 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600/30 focus:border-purple-600 font-bold bg-white"
                  required
                >
                  <option value="Single">Single</option>
                  <option value="Married">Married</option>
                  <option value="Divorced / Separated">Divorced / Separated</option>
                  <option value="Widowed">Widowed</option>
                </select>
              </div>
            </div>

            {/* Conditional Spouse Details if Married */}
            {formData.maritalStatus === 'Married' && (
              <div className="p-4 bg-purple-50/50 border border-purple-200/70 rounded-2xl space-y-3 animate-fadeIn">
                <div className="flex items-center gap-2 text-purple-900 font-bold text-xs">
                  <HeartHandshake className="w-4 h-4 text-purple-700" />
                  <span>Spouse Details</span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">Spouse Name</label>
                    <input
                      type="text"
                      name="spouseName"
                      value={formData.spouseName || ''}
                      onChange={handleChange}
                      placeholder="e.g. Priya Sharma"
                      className="w-full text-xs px-3.5 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600/30 focus:border-purple-600 font-medium bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">Spouse Date of Birth</label>
                    <input
                      type="date"
                      name="spouseDob"
                      value={formData.spouseDob || ''}
                      onChange={handleChange}
                      className="w-full text-xs px-3.5 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600/30 focus:border-purple-600 font-medium bg-white"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Children Section with Toggle */}
            <div className="p-4 bg-slate-50 border border-slate-200/80 rounded-2xl space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Baby className="w-4 h-4 text-purple-700" />
                  <span className="font-bold text-xs text-slate-900">Do you have children?</span>
                </div>
                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="radio"
                      name="hasChildren"
                      value="No"
                      checked={formData.hasChildren === 'No' || formData.hasChildren === false || !formData.hasChildren}
                      onChange={() => {
                        setFormData(prev => {
                          const updated = {
                            ...prev,
                            hasChildren: 'No',
                            child1Name: '',
                            child1Dob: '',
                            child2Name: '',
                            child2Dob: ''
                          };
                          updated.childDetails = buildSpouseKidsString(updated);
                          updated.completionPercentage = calculateCompletion(updated);
                          return updated;
                        });
                      }}
                      className="text-purple-600 focus:ring-purple-500"
                    />
                    <span>No</span>
                  </label>
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="radio"
                      name="hasChildren"
                      value="Yes"
                      checked={formData.hasChildren === 'Yes' || formData.hasChildren === true}
                      onChange={() => {
                        setFormData(prev => {
                          const updated = {
                            ...prev,
                            hasChildren: 'Yes'
                          };
                          updated.childDetails = buildSpouseKidsString(updated);
                          updated.completionPercentage = calculateCompletion(updated);
                          return updated;
                        });
                      }}
                      className="text-purple-600 focus:ring-purple-500"
                    />
                    <span>Yes</span>
                  </label>
                </div>
              </div>

              {(formData.hasChildren === 'Yes' || formData.hasChildren === true) && (
                <div className="pt-3 border-t border-slate-200 space-y-4 animate-fadeIn">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* Child 1 */}
                    <div className="p-3.5 bg-white border border-slate-200 rounded-xl space-y-3 shadow-xs">
                      <span className="text-[11px] font-bold text-purple-800 uppercase tracking-wider">Child 1 Details</span>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">Child 1 Name</label>
                        <input
                          type="text"
                          name="child1Name"
                          value={formData.child1Name || ''}
                          onChange={handleChange}
                          placeholder="e.g. Aarav Sharma"
                          className="w-full text-xs px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-600/30 focus:border-purple-600 font-medium"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">Child 1 Date of Birth</label>
                        <input
                          type="date"
                          name="child1Dob"
                          value={formData.child1Dob || ''}
                          onChange={handleChange}
                          className="w-full text-xs px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-600/30 focus:border-purple-600 font-medium"
                        />
                      </div>
                    </div>

                    {/* Child 2 */}
                    <div className="p-3.5 bg-white border border-slate-200 rounded-xl space-y-3 shadow-xs">
                      <span className="text-[11px] font-bold text-purple-800 uppercase tracking-wider">Child 2 Details</span>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">Child 2 Name</label>
                        <input
                          type="text"
                          name="child2Name"
                          value={formData.child2Name || ''}
                          onChange={handleChange}
                          placeholder="e.g. Ananya Sharma"
                          className="w-full text-xs px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-600/30 focus:border-purple-600 font-medium"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">Child 2 Date of Birth</label>
                        <input
                          type="date"
                          name="child2Dob"
                          value={formData.child2Dob || ''}
                          onChange={handleChange}
                          className="w-full text-xs px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-600/30 focus:border-purple-600 font-medium"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Address Subsection */}
            <div className="pt-4 border-t border-slate-200 space-y-4">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-extrabold text-slate-900 uppercase tracking-wider">Address Details</h4>
                <button
                  type="button"
                  onClick={handleCopyCurrentToPermanentAddress}
                  className="text-xs text-purple-700 font-bold hover:underline cursor-pointer flex items-center gap-1"
                >
                  Copy Current Address to Permanent
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Current Address *</label>
                  <textarea
                    name="currentAddress"
                    value={formData.currentAddress || ''}
                    onChange={handleChange}
                    rows={3}
                    placeholder="House/Flat No., Street, Area, City, State, Pincode"
                    className="w-full text-xs p-3 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600/30 focus:border-purple-600 font-medium"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Permanent Address *</label>
                  <textarea
                    name="permanentAddress"
                    value={formData.permanentAddress || ''}
                    onChange={handleChange}
                    rows={3}
                    placeholder="Permanent hometown address as per ID proof"
                    className="w-full text-xs p-3 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600/30 focus:border-purple-600 font-medium"
                    required
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* SECTION 3: Get to Know You */}
        {currentSection === 3 && (
          <div className="space-y-6 animate-fadeIn">
            <div id="section-content-header" className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
                  <Heart className="w-5 h-5 text-purple-700" />
                  SECTION 3 — Get to Know You
                </h3>
                <p className="text-sm font-medium text-slate-600 mt-1">Help us introduce you to the team!</p>
              </div>
              <span className="text-xs font-bold text-purple-800 bg-purple-50 px-3 py-1 rounded-full border border-purple-200">
                3 of 9
              </span>
            </div>

            <div className="space-y-6">
              <div className="bg-slate-50 p-5 rounded-2xl border border-slate-200/80 space-y-2">
                <label className="block text-xs font-extrabold text-slate-900">
                  What's one thing you're passionate about and could talk about for hours? *
                </label>
                <p className="text-xs font-normal text-slate-600 italic">
                  Example: cafes, books, travel, fitness, movies, photography etc.
                </p>
                <textarea
                  name="passion"
                  value={formData.passion || ''}
                  onChange={handleChange}
                  rows={3}
                  placeholder="Share what excites you (e.g. specialty coffee brewing, sci-fi novels, long-distance cycling...)"
                  className="w-full text-xs p-3.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600/30 focus:border-purple-600 font-medium bg-white"
                  required
                />
              </div>

              <div className="bg-slate-50 p-5 rounded-2xl border border-slate-200/80 space-y-2">
                <label className="block text-xs font-extrabold text-slate-900">
                  What's one hobby or community activity you'd love to make time for? *
                </label>
                <p className="text-xs font-normal text-slate-600 italic">
                  Example: social service, theatre, volunteering, music, dance or sports
                </p>
                <textarea
                  name="hobbiesCommunity"
                  value={formData.hobbiesCommunity || ''}
                  onChange={handleChange}
                  rows={3}
                  placeholder="Share your interests (e.g. playing badminton, volunteering, learning acoustic guitar...)"
                  className="w-full text-xs p-3.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600/30 focus:border-purple-600 font-medium bg-white"
                  required
                />
              </div>
            </div>
          </div>
        )}

        {/* SECTION 4: Emergency Contact Details */}
        {currentSection === 4 && (
          <div className="space-y-6 animate-fadeIn">
            <div id="section-content-header" className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
                  <PhoneCall className="w-5 h-5 text-purple-700" />
                  SECTION 4 — Emergency Contact Details
                </h3>
                <p className="text-sm font-medium text-slate-600 mt-1">Provide a primary family or emergency contact.</p>
              </div>
              <span className="text-xs font-bold text-purple-800 bg-purple-50 px-3 py-1 rounded-full border border-purple-200">
                4 of 9
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Emergency Contact Name *</label>
                <input
                  type="text"
                  name="emergencyContactName"
                  value={formData.emergencyContactName || ''}
                  onChange={handleChange}
                  placeholder="e.g. Priya Sharma"
                  className="w-full text-xs px-3.5 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600/30 focus:border-purple-600 font-medium"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Relationship with Emergency Contact *</label>
                <input
                  type="text"
                  name="emergencyContactRelation"
                  value={formData.emergencyContactRelation || ''}
                  onChange={handleChange}
                  placeholder="e.g. Spouse / Father / Mother / Sibling"
                  className="w-full text-xs px-3.5 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600/30 focus:border-purple-600 font-medium"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Emergency Contact Number *</label>
                <input
                  type="tel"
                  name="emergencyContactPhone"
                  value={formData.emergencyContactPhone || ''}
                  onChange={handleChange}
                  placeholder="+91 98765 00112"
                  className="w-full text-xs px-3.5 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600/30 focus:border-purple-600 font-medium"
                  required
                />
              </div>
            </div>
          </div>
        )}

        {/* SECTION 5: Education Details */}
        {currentSection === 5 && (
          <div className="space-y-6 animate-fadeIn">
            <div id="section-content-header" className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
                  <GraduationCap className="w-5 h-5 text-purple-700" />
                  SECTION 5 — Education Details
                </h3>
                <p className="text-sm font-medium text-slate-600 mt-1">Academic qualifications and highest degree information.</p>
              </div>
              <span className="text-xs font-bold text-purple-800 bg-purple-50 px-3 py-1 rounded-full border border-purple-200">
                5 of 9
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Highest Qualification *</label>
                <input
                  type="text"
                  name="highestQualification"
                  value={formData.highestQualification || ''}
                  onChange={handleChange}
                  placeholder="e.g. B.Tech Computer Science / MBA"
                  className="w-full text-xs px-3.5 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600/30 focus:border-purple-600 font-medium"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">College / University Name *</label>
                <input
                  type="text"
                  name="collegeUniversity"
                  value={formData.collegeUniversity || ''}
                  onChange={handleChange}
                  placeholder="e.g. NIT Kurukshetra / Delhi University"
                  className="w-full text-xs px-3.5 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600/30 focus:border-purple-600 font-medium"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Year of Passing *</label>
                <input
                  type="text"
                  name="yearOfPassing"
                  value={formData.yearOfPassing || ''}
                  onChange={handleChange}
                  placeholder="e.g. 2021"
                  className="w-full text-xs px-3.5 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600/30 focus:border-purple-600 font-medium"
                  required
                />
              </div>
            </div>
          </div>
        )}

        {/* SECTION 6: Employment Details */}
        {currentSection === 6 && (
          <div className="space-y-6 animate-fadeIn">
            <div id="section-content-header" className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
                  <Briefcase className="w-5 h-5 text-purple-700" />
                  SECTION 6 — Employment Details
                </h3>
                <p className="text-sm font-medium text-slate-600 mt-1">Details regarding your career background and work history.</p>
              </div>
              <span className="text-xs font-bold text-purple-800 bg-purple-50 px-3 py-1 rounded-full border border-purple-200">
                6 of 9
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Previous Company Name</label>
                <input
                  type="text"
                  name="previousCompany"
                  value={formData.previousCompany || ''}
                  onChange={handleChange}
                  placeholder="e.g. Zomato Media / Salesforce"
                  className="w-full text-xs px-3.5 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600/30 focus:border-purple-600 font-medium"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Previous Designation</label>
                <input
                  type="text"
                  name="previousDesignation"
                  value={formData.previousDesignation || ''}
                  onChange={handleChange}
                  placeholder="e.g. Software Engineer / Product Specialist"
                  className="w-full text-xs px-3.5 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600/30 focus:border-purple-600 font-medium"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Total Work Experience</label>
                <input
                  type="text"
                  name="totalWorkExperience"
                  value={formData.totalWorkExperience || ''}
                  onChange={handleChange}
                  placeholder="e.g. 4.5 Years"
                  className="w-full text-xs px-3.5 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600/30 focus:border-purple-600 font-medium"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Last Working Date</label>
                <input
                  type="date"
                  name="lastWorkingDate"
                  value={formData.lastWorkingDate || ''}
                  onChange={handleChange}
                  className="w-full text-xs px-3.5 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600/30 focus:border-purple-600 font-medium"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">UAN Number (PF Universal Account No.)</label>
                <input
                  type="text"
                  name="uanNumber"
                  value={formData.uanNumber || ''}
                  onChange={handleChange}
                  placeholder="12-digit UAN"
                  className="w-full text-xs px-3.5 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600/30 focus:border-purple-600 font-mono tracking-wider font-medium"
                />
              </div>
            </div>
          </div>
        )}

        {/* SECTION 7: Identity Details */}
        {currentSection === 7 && (
          <div className="space-y-6 animate-fadeIn">
            <div id="section-content-header" className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
                  <Camera className="w-5 h-5 text-purple-700" />
                  SECTION 7 — Identity Details
                </h3>
                <p className="text-sm font-medium text-slate-600 mt-1">
                  {DOCUMENT_UPLOADS_ENABLED
                    ? 'Statutory numbers and required document uploads.'
                    : 'Statutory numbers. Document uploads will be collected by HR for now.'}
                </p>
              </div>
              <span className="text-xs font-bold text-purple-800 bg-purple-50 px-3 py-1 rounded-full border border-purple-200">
                7 of 9
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Aadhaar Card Number *</label>
                <input
                  type="text"
                  name="aadhaarNumber"
                  value={formData.aadhaarNumber || ''}
                  onChange={handleChange}
                  placeholder="12-digit Aadhaar Number"
                  className={`w-full text-xs px-3.5 py-2.5 border rounded-xl focus:outline-none focus:ring-2 font-mono font-medium ${
                    formData.aadhaarNumber && !isValidAadhaar(formData.aadhaarNumber)
                      ? 'border-rose-400 bg-rose-50/50 focus:ring-rose-500/30'
                      : 'border-slate-300 focus:ring-purple-600/30 focus:border-purple-600'
                  }`}
                  required
                />
                {formData.aadhaarNumber && !isValidAadhaar(formData.aadhaarNumber) && (
                  <p className="text-[10px] text-rose-600 mt-1 font-semibold">Must be exactly 12 digits</p>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">PAN Card Number *</label>
                <input
                  type="text"
                  name="panNumber"
                  value={formData.panNumber || ''}
                  onChange={handleChange}
                  placeholder="10-digit PAN (e.g. ABCDE1234F)"
                  className={`w-full text-xs px-3.5 py-2.5 border rounded-xl focus:outline-none focus:ring-2 font-mono uppercase font-medium ${
                    formData.panNumber && !isValidPan(formData.panNumber)
                      ? 'border-rose-400 bg-rose-50/50 focus:ring-rose-500/30'
                      : 'border-slate-300 focus:ring-purple-600/30 focus:border-purple-600'
                  }`}
                  required
                />
                {formData.panNumber && !isValidPan(formData.panNumber) && (
                  <p className="text-[10px] text-rose-600 mt-1 font-semibold">Format e.g. ABCDE1234F</p>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Want to Opt for PF? *</label>
                <select
                  name="pfOptIn"
                  value={formData.pfOptIn || 'Yes'}
                  onChange={handleChange}
                  className="w-full text-xs px-3.5 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600/30 focus:border-purple-600 font-bold"
                  required
                >
                  <option value="Yes">Yes</option>
                  <option value="No">No</option>
                </select>
              </div>
            </div>

            {/* Document uploads are switched off until file storage is configured */}
            {!DOCUMENT_UPLOADS_ENABLED && (
              <div className="pt-4 border-t border-slate-200">
                <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 text-xs text-amber-950 space-y-1">
                  <p className="font-bold">Document uploads are paused for now</p>
                  <p>
                    Your HR team will collect your Aadhaar, PAN and photos directly. Everything else
                    in this form works as usual and you can submit it.
                  </p>
                </div>
              </div>
            )}

            {/* Document Upload Grid */}
            <div className={DOCUMENT_UPLOADS_ENABLED ? 'pt-4 border-t border-slate-200 space-y-4' : 'hidden'}>
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-extrabold text-slate-900 uppercase tracking-wider">
                  Mandatory Identity Document Uploads (Firebase Storage)
                </h4>
                <span className="text-[11px] text-purple-700 font-bold flex items-center gap-1">
                  <Lock className="w-3.5 h-3.5" /> Secure Storage
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                
                {/* 1. Aadhaar Card Upload */}
                <div className="p-4 border border-slate-200 rounded-2xl bg-slate-50/70 hover:bg-white transition space-y-3 shadow-2xs">
                  <input
                    ref={aadhaarInputRef}
                    type="file"
                    accept="image/*,.pdf"
                    disabled={uploadingState['aadhaarDocUrl']}
                    onChange={(e) => handleFileUpload('aadhaarDocUrl', 'aadhaarDocName', 'Aadhaar Card', e)}
                    className="hidden"
                  />

                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <FileText className="w-4 h-4 text-purple-700" />
                      <span className="font-bold text-xs text-slate-900">Aadhaar Card Upload *</span>
                    </div>
                    {formData.aadhaarDocUrl ? (
                      <span className="text-[10px] font-bold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded-full flex items-center gap-1 border border-emerald-200">
                        <Check className="w-3 h-3 text-emerald-600" /> Uploaded
                      </span>
                    ) : (
                      <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full border border-amber-200">
                        Required
                      </span>
                    )}
                  </div>

                  {uploadingState['aadhaarDocUrl'] && (
                    <div className="p-3 bg-purple-50 rounded-xl border border-purple-200 flex items-center gap-3">
                      <RefreshCw className="w-4 h-4 text-purple-700 animate-spin shrink-0" />
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-bold text-purple-900">Uploading Aadhaar to Firebase Storage...</p>
                        <p className="text-[10px] text-purple-700">Please wait while the file is secured</p>
                      </div>
                    </div>
                  )}

                  {uploadErrors['aadhaarDocUrl'] && !uploadingState['aadhaarDocUrl'] && (
                    <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-[11px] flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span className="flex-1">{uploadErrors['aadhaarDocUrl']}</span>
                    </div>
                  )}

                  {formData.aadhaarDocUrl && !uploadingState['aadhaarDocUrl'] && (
                    <div className="space-y-2.5">
                      <div className="p-2.5 bg-white rounded-xl border border-slate-200 flex items-center justify-between gap-3 shadow-2xs">
                        <div className="flex items-center gap-2.5 min-w-0 overflow-hidden">
                          {formData.aadhaarDocUrl.startsWith('data:image') || formData.aadhaarDocUrl.includes('firebasestorage') ? (
                            <img src={formData.aadhaarDocUrl} alt="Aadhaar preview" className="w-12 h-12 object-cover rounded-lg border border-slate-200 shrink-0 shadow-2xs" />
                          ) : (
                            <div className="w-10 h-10 rounded-lg bg-purple-100 text-purple-700 flex items-center justify-center shrink-0 border border-purple-200">
                              <FileText className="w-5 h-5" />
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold text-slate-800 truncate font-mono">
                              {formData.aadhaarDocName || 'aadhaar_card.pdf'}
                            </p>
                            <p className="text-[10px] text-emerald-600 font-semibold flex items-center gap-1 mt-0.5">
                              <CheckCircle2 className="w-3 h-3 text-emerald-500" /> Stored in Firebase
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <a
                            href={formData.aadhaarDocUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-lg transition flex items-center gap-1 cursor-pointer border border-slate-200"
                            title="View Aadhaar Card in new tab"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>View</span>
                          </a>
                          <a
                            href={formData.aadhaarDocUrl}
                            download={formData.aadhaarDocName || 'aadhaar_card'}
                            target="_blank"
                            rel="noreferrer"
                            className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-lg transition flex items-center gap-1 cursor-pointer border border-slate-200"
                            title="Download Aadhaar Card copy"
                          >
                            <Download className="w-3.5 h-3.5 text-slate-600" />
                            <span>Download</span>
                          </a>
                        </div>
                      </div>

                      {!isLockedReadOnly && (
                        <div className="flex items-center gap-2 pt-0.5">
                          <button
                            type="button"
                            onClick={() => setDocActionModal({
                              type: 'replace',
                              fieldUrlKey: 'aadhaarDocUrl',
                              fieldNameKey: 'aadhaarDocName',
                              docTitle: 'Aadhaar Card',
                              acceptTypes: 'image/*,.pdf'
                            })}
                            className="flex-1 py-1.5 px-3 bg-purple-50 hover:bg-purple-100 text-purple-900 border border-purple-200 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs"
                          >
                            <RefreshCw className="w-3.5 h-3.5 text-purple-700" />
                            <span>Replace / Re-upload</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setDocActionModal({
                              type: 'remove',
                              fieldUrlKey: 'aadhaarDocUrl',
                              fieldNameKey: 'aadhaarDocName',
                              docTitle: 'Aadhaar Card',
                              acceptTypes: 'image/*,.pdf'
                            })}
                            className="py-1.5 px-3 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                            <span>Remove</span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {!formData.aadhaarDocUrl && !uploadingState['aadhaarDocUrl'] && (
                    isLockedReadOnly ? (
                      <div className="p-3 bg-slate-100 border border-slate-200 rounded-xl text-center text-xs text-slate-500 font-medium">
                        No Aadhaar document uploaded prior to joining lock.
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => aadhaarInputRef.current?.click()}
                        className="w-full p-4 border-2 border-dashed border-purple-300 hover:border-purple-500 rounded-xl bg-purple-50/40 hover:bg-purple-50/80 transition flex flex-col items-center justify-center gap-1.5 cursor-pointer group text-center"
                      >
                        <div className="w-8 h-8 rounded-full bg-purple-100 text-purple-700 flex items-center justify-center group-hover:scale-110 transition">
                          <Upload className="w-4 h-4" />
                        </div>
                        <span className="text-xs font-bold text-purple-900">
                          Click to upload Aadhaar Card
                        </span>
                        <span className="text-[10px] text-slate-500 font-medium">
                          Images (PNG, JPG) or PDF up to 15MB
                        </span>
                      </button>
                    )
                  )}
                </div>

                {/* 2. PAN Card Upload */}
                <div className="p-4 border border-slate-200 rounded-2xl bg-slate-50/70 hover:bg-white transition space-y-3 shadow-2xs">
                  <input
                    ref={panInputRef}
                    type="file"
                    accept="image/*,.pdf"
                    disabled={uploadingState['panDocUrl']}
                    onChange={(e) => handleFileUpload('panDocUrl', 'panDocName', 'PAN Card', e)}
                    className="hidden"
                  />

                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <FileText className="w-4 h-4 text-purple-700" />
                      <span className="font-bold text-xs text-slate-900">PAN Card Upload *</span>
                    </div>
                    {formData.panDocUrl ? (
                      <span className="text-[10px] font-bold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded-full flex items-center gap-1 border border-emerald-200">
                        <Check className="w-3 h-3 text-emerald-600" /> Uploaded
                      </span>
                    ) : (
                      <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full border border-amber-200">
                        Required
                      </span>
                    )}
                  </div>

                  {uploadingState['panDocUrl'] && (
                    <div className="p-3 bg-purple-50 rounded-xl border border-purple-200 flex items-center gap-3">
                      <RefreshCw className="w-4 h-4 text-purple-700 animate-spin shrink-0" />
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-bold text-purple-900">Uploading PAN Card to Firebase Storage...</p>
                        <p className="text-[10px] text-purple-700">Please wait while the file is secured</p>
                      </div>
                    </div>
                  )}

                  {uploadErrors['panDocUrl'] && !uploadingState['panDocUrl'] && (
                    <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-[11px] flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span className="flex-1">{uploadErrors['panDocUrl']}</span>
                    </div>
                  )}

                  {formData.panDocUrl && !uploadingState['panDocUrl'] && (
                    <div className="space-y-2.5">
                      <div className="p-2.5 bg-white rounded-xl border border-slate-200 flex items-center justify-between gap-3 shadow-2xs">
                        <div className="flex items-center gap-2.5 min-w-0 overflow-hidden">
                          {formData.panDocUrl.startsWith('data:image') || formData.panDocUrl.includes('firebasestorage') ? (
                            <img src={formData.panDocUrl} alt="PAN preview" className="w-12 h-12 object-cover rounded-lg border border-slate-200 shrink-0 shadow-2xs" />
                          ) : (
                            <div className="w-10 h-10 rounded-lg bg-purple-100 text-purple-700 flex items-center justify-center shrink-0 border border-purple-200">
                              <FileText className="w-5 h-5" />
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold text-slate-800 truncate font-mono">
                              {formData.panDocName || 'pan_card.pdf'}
                            </p>
                            <p className="text-[10px] text-emerald-600 font-semibold flex items-center gap-1 mt-0.5">
                              <CheckCircle2 className="w-3 h-3 text-emerald-500" /> Stored in Firebase
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <a
                            href={formData.panDocUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-lg transition flex items-center gap-1 cursor-pointer border border-slate-200"
                            title="View PAN Card in new tab"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>View</span>
                          </a>
                          <a
                            href={formData.panDocUrl}
                            download={formData.panDocName || 'pan_card'}
                            target="_blank"
                            rel="noreferrer"
                            className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-lg transition flex items-center gap-1 cursor-pointer border border-slate-200"
                            title="Download PAN Card copy"
                          >
                            <Download className="w-3.5 h-3.5 text-slate-600" />
                            <span>Download</span>
                          </a>
                        </div>
                      </div>

                      {!isLockedReadOnly && (
                        <div className="flex items-center gap-2 pt-0.5">
                          <button
                            type="button"
                            onClick={() => setDocActionModal({
                              type: 'replace',
                              fieldUrlKey: 'panDocUrl',
                              fieldNameKey: 'panDocName',
                              docTitle: 'PAN Card',
                              acceptTypes: 'image/*,.pdf'
                            })}
                            className="flex-1 py-1.5 px-3 bg-purple-50 hover:bg-purple-100 text-purple-900 border border-purple-200 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs"
                          >
                            <RefreshCw className="w-3.5 h-3.5 text-purple-700" />
                            <span>Replace / Re-upload</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setDocActionModal({
                              type: 'remove',
                              fieldUrlKey: 'panDocUrl',
                              fieldNameKey: 'panDocName',
                              docTitle: 'PAN Card',
                              acceptTypes: 'image/*,.pdf'
                            })}
                            className="py-1.5 px-3 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                            <span>Remove</span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {!formData.panDocUrl && !uploadingState['panDocUrl'] && (
                    isLockedReadOnly ? (
                      <div className="p-3 bg-slate-100 border border-slate-200 rounded-xl text-center text-xs text-slate-500 font-medium">
                        No PAN Card document uploaded prior to joining lock.
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => panInputRef.current?.click()}
                        className="w-full p-4 border-2 border-dashed border-purple-300 hover:border-purple-500 rounded-xl bg-purple-50/40 hover:bg-purple-50/80 transition flex flex-col items-center justify-center gap-1.5 cursor-pointer group text-center"
                      >
                        <div className="w-8 h-8 rounded-full bg-purple-100 text-purple-700 flex items-center justify-center group-hover:scale-110 transition">
                          <Upload className="w-4 h-4" />
                        </div>
                        <span className="text-xs font-bold text-purple-900">
                          Click to upload PAN Card
                        </span>
                        <span className="text-[10px] text-slate-500 font-medium">
                          Images (PNG, JPG) or PDF up to 15MB
                        </span>
                      </button>
                    )
                  )}
                </div>

                {/* 3. Clear Professional Photo Upload */}
                <div className="p-4 border border-slate-200 rounded-2xl bg-slate-50/70 hover:bg-white transition space-y-3 shadow-2xs">
                  <input
                    ref={proPhotoInputRef}
                    type="file"
                    accept="image/*"
                    disabled={uploadingState['professionalPhotoUrl']}
                    onChange={(e) => handleFileUpload('professionalPhotoUrl', 'professionalPhotoName', 'Professional Photo', e)}
                    className="hidden"
                  />

                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Image className="w-4 h-4 text-purple-700" />
                      <span className="font-bold text-xs text-slate-900">Clear Professional Photo *</span>
                    </div>
                    {formData.professionalPhotoUrl ? (
                      <span className="text-[10px] font-bold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded-full flex items-center gap-1 border border-emerald-200">
                        <Check className="w-3 h-3 text-emerald-600" /> Uploaded
                      </span>
                    ) : (
                      <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full border border-amber-200">
                        Required
                      </span>
                    )}
                  </div>

                  {uploadingState['professionalPhotoUrl'] && (
                    <div className="p-3 bg-purple-50 rounded-xl border border-purple-200 flex items-center gap-3">
                      <RefreshCw className="w-4 h-4 text-purple-700 animate-spin shrink-0" />
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-bold text-purple-900">Uploading Photo to Firebase Storage...</p>
                        <p className="text-[10px] text-purple-700">Please wait while the photo is secured</p>
                      </div>
                    </div>
                  )}

                  {uploadErrors['professionalPhotoUrl'] && !uploadingState['professionalPhotoUrl'] && (
                    <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-[11px] flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span className="flex-1">{uploadErrors['professionalPhotoUrl']}</span>
                    </div>
                  )}

                  {formData.professionalPhotoUrl && !uploadingState['professionalPhotoUrl'] && (
                    <div className="space-y-2.5">
                      <div className="p-2.5 bg-white rounded-xl border border-slate-200 flex items-center justify-between gap-3 shadow-2xs">
                        <div className="flex items-center gap-2.5 min-w-0 overflow-hidden">
                          <img
                            src={formData.professionalPhotoUrl}
                            alt="Professional Photo"
                            className="w-12 h-12 object-cover rounded-lg border border-slate-200 shrink-0 shadow-2xs"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold text-slate-800 truncate font-mono">
                              {formData.professionalPhotoName || 'professional_headshot.jpg'}
                            </p>
                            <p className="text-[10px] text-emerald-600 font-semibold flex items-center gap-1 mt-0.5">
                              <CheckCircle2 className="w-3 h-3 text-emerald-500" /> Stored in Firebase
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <a
                            href={formData.professionalPhotoUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-lg transition flex items-center gap-1 cursor-pointer border border-slate-200"
                            title="View Professional Photo in new tab"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>View</span>
                          </a>
                          <a
                            href={formData.professionalPhotoUrl}
                            download={formData.professionalPhotoName || 'professional_photo'}
                            target="_blank"
                            rel="noreferrer"
                            className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-lg transition flex items-center gap-1 cursor-pointer border border-slate-200"
                            title="Download Professional Photo copy"
                          >
                            <Download className="w-3.5 h-3.5 text-slate-600" />
                            <span>Download</span>
                          </a>
                        </div>
                      </div>

                      {!isLockedReadOnly && (
                        <div className="flex items-center gap-2 pt-0.5">
                          <button
                            type="button"
                            onClick={() => setDocActionModal({
                              type: 'replace',
                              fieldUrlKey: 'professionalPhotoUrl',
                              fieldNameKey: 'professionalPhotoName',
                              docTitle: 'Professional Photo',
                              acceptTypes: 'image/*'
                            })}
                            className="flex-1 py-1.5 px-3 bg-purple-50 hover:bg-purple-100 text-purple-900 border border-purple-200 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs"
                          >
                            <RefreshCw className="w-3.5 h-3.5 text-purple-700" />
                            <span>Replace / Re-upload</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setDocActionModal({
                              type: 'remove',
                              fieldUrlKey: 'professionalPhotoUrl',
                              fieldNameKey: 'professionalPhotoName',
                              docTitle: 'Professional Photo',
                              acceptTypes: 'image/*'
                            })}
                            className="py-1.5 px-3 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                            <span>Remove</span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {!formData.professionalPhotoUrl && !uploadingState['professionalPhotoUrl'] && (
                    isLockedReadOnly ? (
                      <div className="p-3 bg-slate-100 border border-slate-200 rounded-xl text-center text-xs text-slate-500 font-medium">
                        No Professional Photo uploaded prior to joining lock.
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => proPhotoInputRef.current?.click()}
                        className="w-full p-4 border-2 border-dashed border-purple-300 hover:border-purple-500 rounded-xl bg-purple-50/40 hover:bg-purple-50/80 transition flex flex-col items-center justify-center gap-1.5 cursor-pointer group text-center"
                      >
                        <div className="w-8 h-8 rounded-full bg-purple-100 text-purple-700 flex items-center justify-center group-hover:scale-110 transition">
                          <Upload className="w-4 h-4" />
                        </div>
                        <span className="text-xs font-bold text-purple-900">
                          Click to upload Professional Photo
                        </span>
                        <span className="text-[10px] text-slate-500 font-medium">
                          Clear face portrait (PNG, JPG) up to 15MB
                        </span>
                      </button>
                    )
                  )}
                </div>

                {/* 4. Clear Casual Photo Upload */}
                <div className="p-4 border border-slate-200 rounded-2xl bg-slate-50/70 hover:bg-white transition space-y-3 shadow-2xs">
                  <input
                    ref={casualPhotoInputRef}
                    type="file"
                    accept="image/*"
                    disabled={uploadingState['casualPhotoUrl']}
                    onChange={(e) => handleFileUpload('casualPhotoUrl', 'casualPhotoName', 'Casual Photo', e)}
                    className="hidden"
                  />

                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Camera className="w-4 h-4 text-purple-700" />
                      <span className="font-bold text-xs text-slate-900">Clear Casual Photo *</span>
                    </div>
                    {formData.casualPhotoUrl ? (
                      <span className="text-[10px] font-bold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded-full flex items-center gap-1 border border-emerald-200">
                        <Check className="w-3 h-3 text-emerald-600" /> Uploaded
                      </span>
                    ) : (
                      <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full border border-amber-200">
                        Required
                      </span>
                    )}
                  </div>

                  {uploadingState['casualPhotoUrl'] && (
                    <div className="p-3 bg-purple-50 rounded-xl border border-purple-200 flex items-center gap-3">
                      <RefreshCw className="w-4 h-4 text-purple-700 animate-spin shrink-0" />
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-bold text-purple-900">Uploading Photo to Firebase Storage...</p>
                        <p className="text-[10px] text-purple-700">Please wait while the photo is secured</p>
                      </div>
                    </div>
                  )}

                  {uploadErrors['casualPhotoUrl'] && !uploadingState['casualPhotoUrl'] && (
                    <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-[11px] flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span className="flex-1">{uploadErrors['casualPhotoUrl']}</span>
                    </div>
                  )}

                  {formData.casualPhotoUrl && !uploadingState['casualPhotoUrl'] && (
                    <div className="space-y-2.5">
                      <div className="p-2.5 bg-white rounded-xl border border-slate-200 flex items-center justify-between gap-3 shadow-2xs">
                        <div className="flex items-center gap-2.5 min-w-0 overflow-hidden">
                          <img
                            src={formData.casualPhotoUrl}
                            alt="Casual Photo"
                            className="w-12 h-12 object-cover rounded-lg border border-slate-200 shrink-0 shadow-2xs"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold text-slate-800 truncate font-mono">
                              {formData.casualPhotoName || 'casual_photo.jpg'}
                            </p>
                            <p className="text-[10px] text-emerald-600 font-semibold flex items-center gap-1 mt-0.5">
                              <CheckCircle2 className="w-3 h-3 text-emerald-500" /> Stored in Firebase
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <a
                            href={formData.casualPhotoUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-lg transition flex items-center gap-1 cursor-pointer border border-slate-200"
                            title="View Casual Photo in new tab"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>View</span>
                          </a>
                          <a
                            href={formData.casualPhotoUrl}
                            download={formData.casualPhotoName || 'casual_photo'}
                            target="_blank"
                            rel="noreferrer"
                            className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-lg transition flex items-center gap-1 cursor-pointer border border-slate-200"
                            title="Download Casual Photo copy"
                          >
                            <Download className="w-3.5 h-3.5 text-slate-600" />
                            <span>Download</span>
                          </a>
                        </div>
                      </div>

                      {!isLockedReadOnly && (
                        <div className="flex items-center gap-2 pt-0.5">
                          <button
                            type="button"
                            onClick={() => setDocActionModal({
                              type: 'replace',
                              fieldUrlKey: 'casualPhotoUrl',
                              fieldNameKey: 'casualPhotoName',
                              docTitle: 'Casual Photo',
                              acceptTypes: 'image/*'
                            })}
                            className="flex-1 py-1.5 px-3 bg-purple-50 hover:bg-purple-100 text-purple-900 border border-purple-200 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs"
                          >
                            <RefreshCw className="w-3.5 h-3.5 text-purple-700" />
                            <span>Replace / Re-upload</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setDocActionModal({
                              type: 'remove',
                              fieldUrlKey: 'casualPhotoUrl',
                              fieldNameKey: 'casualPhotoName',
                              docTitle: 'Casual Photo',
                              acceptTypes: 'image/*'
                            })}
                            className="py-1.5 px-3 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                            <span>Remove</span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {!formData.casualPhotoUrl && !uploadingState['casualPhotoUrl'] && (
                    isLockedReadOnly ? (
                      <div className="p-3 bg-slate-100 border border-slate-200 rounded-xl text-center text-xs text-slate-500 font-medium">
                        No Casual Photo uploaded prior to joining lock.
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => casualPhotoInputRef.current?.click()}
                        className="w-full p-4 border-2 border-dashed border-purple-300 hover:border-purple-500 rounded-xl bg-purple-50/40 hover:bg-purple-50/80 transition flex flex-col items-center justify-center gap-1.5 cursor-pointer group text-center"
                      >
                        <div className="w-8 h-8 rounded-full bg-purple-100 text-purple-700 flex items-center justify-center group-hover:scale-110 transition">
                          <Upload className="w-4 h-4" />
                        </div>
                        <span className="text-xs font-bold text-purple-900">
                          Click to upload Casual Photo
                        </span>
                        <span className="text-[10px] text-slate-500 font-medium">
                          Personal/casual picture (PNG, JPG) up to 15MB
                        </span>
                      </button>
                    )
                  )}
                </div>

              </div>
            </div>
          </div>
        )}

        {/* SECTION 8: Joining Information */}
        {currentSection === 8 && (
          <div className="space-y-6 animate-fadeIn">
            <div id="section-content-header" className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
                  <Calendar className="w-5 h-5 text-purple-700" />
                  SECTION 8 — Joining Information
                </h3>
                <p className="text-sm font-medium text-slate-600 mt-1">Confirm your scheduled joining date and readiness.</p>
              </div>
              <span className="text-xs font-bold text-purple-800 bg-purple-50 px-3 py-1 rounded-full border border-purple-200">
                8 of 9
              </span>
            </div>

            <div className="space-y-5">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Date of Joining *</label>
                <div className="flex items-center gap-3">
                  <input
                    type="date"
                    name="joiningDate"
                    value={formData.joiningDate || candidate.joiningDate || ''}
                    disabled
                    className="w-full max-w-xs text-xs px-3.5 py-2.5 bg-slate-100 border border-slate-300 rounded-xl font-extrabold text-slate-700 cursor-not-allowed"
                  />
                  <span className="text-[11px] text-slate-500 italic">
                    (Pre-filled from official offer letter)
                  </span>
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-bold text-slate-800">
                  Are you comfortable joining on your scheduled date? *
                </label>
                <div className="flex items-center gap-6">
                  <label className="flex items-center gap-2 cursor-pointer font-bold text-xs text-slate-800">
                    <input
                      type="radio"
                      name="isJoiningDateComfortable"
                      value="Yes"
                      checked={formData.isJoiningDateComfortable === 'Yes'}
                      onChange={handleChange}
                      className="w-4 h-4 text-purple-700 focus:ring-purple-600"
                    />
                    Yes
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer font-bold text-xs text-slate-800">
                    <input
                      type="radio"
                      name="isJoiningDateComfortable"
                      value="No"
                      checked={formData.isJoiningDateComfortable === 'No'}
                      onChange={handleChange}
                      className="w-4 h-4 text-purple-700 focus:ring-purple-600"
                    />
                    No
                  </label>
                </div>
              </div>

              {formData.isJoiningDateComfortable === 'No' && (
                <div>
                  <label className="block text-xs font-bold text-slate-800 mb-1.5">
                    If No, please mention the reason: *
                  </label>
                  <textarea
                    name="joiningDateUncomfortableReason"
                    value={formData.joiningDateUncomfortableReason || ''}
                    onChange={handleChange}
                    rows={3}
                    placeholder="Please explain reason for requested extension or date adjustment..."
                    className="w-full text-xs p-3.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600/30 focus:border-purple-600 font-medium"
                    required
                  />
                </div>
              )}
            </div>
          </div>
        )}

        {/* SECTION 9: Declaration */}
        {currentSection === 9 && (
          <div className="space-y-6 animate-fadeIn">
            <div id="section-content-header" className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
                  <ShieldCheck className="w-5 h-5 text-purple-700" />
                  SECTION 9 — Declaration
                </h3>
                <p className="text-sm font-medium text-slate-600 mt-1">Review statement and execute final submission.</p>
              </div>
              <span className="text-xs font-bold text-purple-800 bg-purple-50 px-3 py-1 rounded-full border border-purple-200">
                9 of 9
              </span>
            </div>

            <div className="bg-purple-50/70 border border-purple-200 p-6 rounded-2xl space-y-4">
              <h4 className="text-sm font-extrabold text-purple-950 flex items-center gap-2">
                <FileCheck className="w-4 h-4 text-purple-700" />
                Applicant Declaration
              </h4>

              <blockquote className="text-xs text-slate-700 bg-white p-4 rounded-xl border border-purple-100 font-medium leading-relaxed shadow-2xs italic">
                "I hereby declare that the information provided by me is true and correct to the best of my knowledge. I understand that any false information may affect my employment."
              </blockquote>

              <label className="flex items-start gap-3 p-3 bg-white rounded-xl border border-purple-200 cursor-pointer hover:bg-purple-50/50 transition">
                <input
                  type="checkbox"
                  name="declarationAccepted"
                  checked={Boolean(formData.declarationAccepted)}
                  onChange={handleChange}
                  className="w-5 h-5 text-purple-700 rounded-md border-slate-300 focus:ring-purple-600 mt-0.5 cursor-pointer shrink-0"
                  required
                />
                <div>
                  <span className="text-xs font-bold text-slate-900 block">
                    I agree to the declaration above *
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Checking this box acts as your official electronic signature for FieldAssist HR records.
                  </span>
                </div>
              </label>
            </div>
          </div>
        )}

        {/* Form Controls Footer */}
        <div className="mt-8 pt-5 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2 w-full sm:w-auto">
            {currentSection > 1 && (
              <button
                type="button"
                onClick={() => handleSectionChange(currentSection - 1)}
                className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs transition flex items-center gap-1.5 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
                Previous Section
              </button>
            )}

            {currentSection < 9 && (
              <button
                type="button"
                onClick={() => handleSectionChange(currentSection + 1)}
                className="px-5 py-2.5 bg-purple-900 hover:bg-purple-950 text-white font-bold rounded-xl text-xs transition flex items-center gap-1.5 cursor-pointer shadow-sm"
              >
                Next Section
                <ChevronRight className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-3 w-full sm:w-auto justify-end">
            {isLockedReadOnly ? (
              <div className="px-4 py-2.5 bg-amber-100 border border-amber-300 text-amber-900 font-bold rounded-xl text-xs flex items-center gap-2 shadow-xs">
                <Lock className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                <span>Form Locked (Read-Only) • Records Verified by HR</span>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => handleSaveDraft()}
                  className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-xl text-xs transition flex items-center gap-2 cursor-pointer"
                >
                  <Save className="w-4 h-4 text-purple-700" />
                  <span>Save Progress</span>
                </button>

                {currentSection === 9 && (
                  <button
                    type="submit"
                    disabled={!formData.declarationAccepted}
                    className="px-6 py-2.5 bg-gradient-to-r from-purple-800 to-indigo-800 hover:from-purple-900 hover:to-indigo-900 text-white font-extrabold rounded-xl text-xs transition flex items-center gap-2 shadow-md cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Send className="w-4 h-4" />
                    <span>Submit Form</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>

      </form>

      {/* Document Replace / Remove Confirmation Modal */}
      {docActionModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-start gap-3">
              <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                docActionModal.type === 'replace' ? 'bg-purple-100 text-purple-700' : 'bg-rose-100 text-rose-700'
              }`}>
                {docActionModal.type === 'replace' ? (
                  <RefreshCw className="w-5 h-5" />
                ) : (
                  <Trash2 className="w-5 h-5" />
                )}
              </div>
              <div className="flex-1">
                <h3 className="text-base font-extrabold text-slate-900">
                  {docActionModal.type === 'replace' ? 'Replace Uploaded Document?' : 'Remove Uploaded Document?'}
                </h3>
                <p className="text-xs text-slate-500 mt-1 font-medium leading-relaxed">
                  {docActionModal.type === 'replace' ? (
                    <>
                      You are about to replace your current <strong className="text-slate-800 font-bold">{docActionModal.docTitle}</strong>.
                      Selecting a new file will replace the current document and update your Pre-Onboarding record.
                    </>
                  ) : (
                    <>
                      Are you sure you want to remove your <strong className="text-slate-800 font-bold">{docActionModal.docTitle}</strong>?
                      This document requirement will be marked as incomplete until you re-upload.
                    </>
                  )}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setDocActionModal(null)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl transition cursor-pointer"
              >
                Cancel
              </button>
              {docActionModal.type === 'replace' ? (
                <button
                  type="button"
                  onClick={handleConfirmReplace}
                  className="px-4 py-2 bg-purple-900 hover:bg-purple-950 text-white font-bold text-xs rounded-xl transition flex items-center gap-1.5 cursor-pointer shadow-sm"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Yes, Choose New File</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleConfirmRemove}
                  className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl transition flex items-center gap-1.5 cursor-pointer shadow-sm"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Yes, Remove Document</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
