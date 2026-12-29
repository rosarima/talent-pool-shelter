const fs = require('fs');
const path = require('path');
const { sampleApplicants } = require('./sampleData');
const { isSupabaseEnabled, getSupabase, throwIfError } = require('./supabaseClient');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DATA_FILE = path.join(DATA_DIR, 'applicants.json');

function ensureDataFile() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(DATA_FILE, JSON.stringify(sampleApplicants, null, 2), 'utf-8');
  }
}

function readLocalApplicants() {
  ensureDataFile();
  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf-8');
    return JSON.parse(raw);
  } catch (err) {
    console.error('Error reading applicants data:', err);
    return sampleApplicants;
  }
}

function writeLocalApplicants(applicants) {
  ensureDataFile();
  fs.writeFileSync(DATA_FILE, JSON.stringify(applicants, null, 2), 'utf-8');
}

function applicantToRow(a) {
  return {
    id: String(a.id),
    sender_name: a.senderName || '',
    sender_email: a.senderEmail || '',
    subject: a.subject || '',
    received_date: a.receivedDate || null,
    received_date_formatted: a.receivedDateFormatted || '',
    body_text: a.bodyText || '',
    cv_file_name: a.cvFileName || null,
    cv_file_path: a.cvFilePath || null,
    status: a.status || 'Diterima',
    is_duplicate: Boolean(a.isDuplicate),
    stage: a.stage || 'Baru',
    cv_view_count: Number(a.cvViewCount) || 0,
    position: a.position || null,
    ai_score: a.aiScore !== undefined && a.aiScore !== null ? Number(a.aiScore) : null,
    ai_reason: a.aiReason || null,
    detected_skills: Array.isArray(a.detectedSkills) ? a.detectedSkills : [],
    qualification_match: a.qualificationMatch || null,
    rejected_at_stage: a.rejectedAtStage || null,
    rejection_note: a.rejectionNote || null,
    rejected_at: a.rejectedAt || null,
    rejected_by: a.rejectedBy || null,
    processed_at: a.processedAt || null
  };
}

function rowToApplicant(r) {
  const obj = {
    id: r.id,
    senderName: r.sender_name,
    senderEmail: r.sender_email,
    subject: r.subject,
    receivedDate: r.received_date,
    receivedDateFormatted: r.received_date_formatted,
    bodyText: r.body_text || '',
    cvFileName: r.cv_file_name,
    cvFilePath: r.cv_file_path,
    status: r.status,
    isDuplicate: Boolean(r.is_duplicate),
    stage: r.stage || 'Baru',
    cvViewCount: Number(r.cv_view_count) || 0,
    position: r.position,
    aiScore: r.ai_score,
    aiReason: r.ai_reason,
    detectedSkills: Array.isArray(r.detected_skills) ? r.detected_skills : [],
    qualificationMatch: r.qualification_match || null
  };
  if (r.processed_at) obj.processedAt = r.processed_at;
  if (r.stage === 'Ditolak' || r.rejected_at || r.rejected_at_stage || r.rejection_note || r.rejected_by) {
    if (r.rejected_at_stage !== null && r.rejected_at_stage !== undefined) obj.rejectedAtStage = r.rejected_at_stage;
    if (r.rejection_note !== null && r.rejection_note !== undefined) obj.rejectionNote = r.rejection_note;
    if (r.rejected_at) obj.rejectedAt = r.rejected_at;
    if (r.rejected_by) obj.rejectedBy = r.rejected_by;
  }
  return obj;
}

async function getApplicants() {
  if (!isSupabaseEnabled()) {
    return readLocalApplicants();
  }
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('applicants')
    .select('*')
    .order('received_date', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false });
  throwIfError(error, 'Gagal mengambil data pelamar');
  return (data || []).map(rowToApplicant);
}

async function saveApplicants(applicants) {
  if (!isSupabaseEnabled()) {
    writeLocalApplicants(applicants);
    return;
  }
  if (!Array.isArray(applicants) || applicants.length === 0) return;
  const supabase = getSupabase();
  const rows = applicants.map(applicantToRow);
  const { error } = await supabase
    .from('applicants')
    .upsert(rows, { onConflict: 'id' });
  throwIfError(error, 'Gagal menyimpan daftar pelamar');
}

async function addApplicant(newApplicant) {
  if (!isSupabaseEnabled()) {
    const applicants = readLocalApplicants();
    applicants.unshift(newApplicant);
    writeLocalApplicants(applicants);
    return newApplicant;
  }
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('applicants')
    .insert(applicantToRow(newApplicant))
    .select()
    .single();
  throwIfError(error, 'Gagal menambah pelamar');
  return rowToApplicant(data);
}

async function deleteApplicant(id) {
  if (!isSupabaseEnabled()) {
    let applicants = readLocalApplicants();
    const initialLength = applicants.length;
    applicants = applicants.filter(a => a.id !== id);
    if (applicants.length !== initialLength) {
      writeLocalApplicants(applicants);
      return true;
    }
    return false;
  }
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('applicants')
    .delete()
    .eq('id', id)
    .select('id');
  throwIfError(error, 'Gagal menghapus pelamar');
  return Array.isArray(data) && data.length > 0;
}

async function updateApplicantStage(id, stage, rejectionMeta = null) {
  if (!isSupabaseEnabled()) {
    const applicants = readLocalApplicants();
    const target = applicants.find(a => a.id === id);
    if (target) {
      target.stage = stage;
      if (stage === 'Ditolak' && rejectionMeta) {
        target.rejectedAtStage = rejectionMeta.rejectedAtStage || '';
        target.rejectionNote = rejectionMeta.rejectionNote || '';
        target.rejectedAt = new Date().toISOString();
        if (rejectionMeta.rejectedBy) target.rejectedBy = rejectionMeta.rejectedBy;
      } else if (stage !== 'Ditolak') {
        delete target.rejectedAtStage;
        delete target.rejectionNote;
        delete target.rejectedAt;
        delete target.rejectedBy;
      }
      writeLocalApplicants(applicants);
      return target;
    }
    return null;
  }

  const supabase = getSupabase();
  const patch = { stage };
  if (stage === 'Ditolak' && rejectionMeta) {
    patch.rejected_at_stage = rejectionMeta.rejectedAtStage || '';
    patch.rejection_note = rejectionMeta.rejectionNote || '';
    patch.rejected_at = new Date().toISOString();
    patch.rejected_by = rejectionMeta.rejectedBy || null;
  } else if (stage !== 'Ditolak') {
    patch.rejected_at_stage = null;
    patch.rejection_note = null;
    patch.rejected_at = null;
    patch.rejected_by = null;
  }

  const { data, error } = await supabase
    .from('applicants')
    .update(patch)
    .eq('id', id)
    .select()
    .maybeSingle();
  throwIfError(error, 'Gagal memperbarui tahap pelamar');
  return data ? rowToApplicant(data) : null;
}

async function incrementCvViewCount(id) {
  if (!isSupabaseEnabled()) {
    const applicants = readLocalApplicants();
    const target = applicants.find(a => a.id === id);
    if (target) {
      target.cvViewCount = (target.cvViewCount || 0) + 1;
      writeLocalApplicants(applicants);
      return target;
    }
    return null;
  }

  const supabase = getSupabase();
  const { data: existing, error: fetchErr } = await supabase
    .from('applicants')
    .select('cv_view_count')
    .eq('id', id)
    .maybeSingle();
  throwIfError(fetchErr, 'Gagal membaca counter CV');
  if (!existing) return null;

  const nextCount = (Number(existing.cv_view_count) || 0) + 1;
  const { data, error } = await supabase
    .from('applicants')
    .update({ cv_view_count: nextCount })
    .eq('id', id)
    .select()
    .maybeSingle();
  throwIfError(error, 'Gagal memperbarui counter CV');
  return data ? rowToApplicant(data) : null;
}

async function updateApplicantAnalysis(id, aiResult) {
  if (!aiResult) return null;
  if (!isSupabaseEnabled()) {
    const applicants = readLocalApplicants();
    const target = applicants.find(a => a.id === id);
    if (!target) return null;
    target.position = aiResult.position;
    target.aiScore = aiResult.aiScore;
    target.aiReason = aiResult.aiReason;
    target.detectedSkills = aiResult.detectedSkills;
    target.qualificationMatch = aiResult.qualificationMatch || null;
    target.processedAt = aiResult.processedAt || new Date().toISOString();
    writeLocalApplicants(applicants);
    return target;
  }

  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('applicants')
    .update({
      position: aiResult.position,
      ai_score: aiResult.aiScore,
      ai_reason: aiResult.aiReason,
      detected_skills: Array.isArray(aiResult.detectedSkills) ? aiResult.detectedSkills : [],
      qualification_match: aiResult.qualificationMatch || null,
      processed_at: aiResult.processedAt || new Date().toISOString()
    })
    .eq('id', id)
    .select()
    .maybeSingle();
  throwIfError(error, 'Gagal memperbarui hasil analisis AI');
  return data ? rowToApplicant(data) : null;
}

async function resetToSampleData() {
  if (!isSupabaseEnabled()) {
    ensureDataFile();
    writeLocalApplicants(sampleApplicants);
    return sampleApplicants;
  }

  const supabase = getSupabase();
  const { error: delErr } = await supabase.from('applicants').delete().neq('id', '');
  throwIfError(delErr, 'Gagal membersihkan tabel pelamar');
  const rows = sampleApplicants.map(applicantToRow);
  const { data, error: insErr } = await supabase.from('applicants').insert(rows).select();
  throwIfError(insErr, 'Gagal mengisi ulang data sampel pelamar');
  return (data || []).map(rowToApplicant);
}

module.exports = {
  getApplicants,
  saveApplicants,
  addApplicant,
  deleteApplicant,
  updateApplicantStage,
  incrementCvViewCount,
  updateApplicantAnalysis,
  resetToSampleData
};
