/**
 * Groups PDFs by Subject -> Unit -> PDFs structure
 * Returns a hierarchical object for folder-like display
 */
export const groupPDFsBySubjectAndUnit = (pdfs) => {
  if (!Array.isArray(pdfs) || pdfs.length === 0) {
    return {};
  }

  return pdfs.reduce((acc, pdf) => {
    const subject = pdf.subject || "General";
    const unit = pdf.unit || "Uncategorized";

    if (!acc[subject]) {
      acc[subject] = {};
    }

    if (!acc[subject][unit]) {
      acc[subject][unit] = [];
    }

    acc[subject][unit].push(pdf);
    return acc;
  }, {});
};

/**
 * Gets all unique subjects from PDFs
 */
export const getUniqueSubjetsFromPDFs = (pdfs) => {
  if (!Array.isArray(pdfs)) return [];
  const subjects = new Set(pdfs.map((pdf) => pdf.subject || "General"));
  return Array.from(subjects).sort();
};

/**
 * Gets all unique units for a given subject
 */
export const getUnitsForSubject = (pdfs, subject) => {
  if (!Array.isArray(pdfs)) return [];
  const units = new Set(
    pdfs
      .filter((pdf) => (pdf.subject || "General") === subject)
      .map((pdf) => pdf.unit || "Uncategorized"),
  );
  return Array.from(units).sort();
};

/**
 * Gets all PDFs for a specific subject and unit
 */
export const getPDFsForSubjectAndUnit = (pdfs, subject, unit) => {
  if (!Array.isArray(pdfs)) return [];
  return pdfs
    .filter(
      (pdf) =>
        (pdf.subject || "General") === subject &&
        (pdf.unit || "Uncategorized") === unit,
    )
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
};

/**
 * Gets summary statistics for PDF organization
 */
export const getPDFStatistics = (pdfs) => {
  if (!Array.isArray(pdfs) || pdfs.length === 0) {
    return {
      totalPDFs: 0,
      totalSubjects: 0,
      totalUnits: 0,
      totalSizeGB: 0,
    };
  }

  const subjects = new Set(pdfs.map((pdf) => pdf.subject || "General"));
  const units = new Set(pdfs.map((pdf) => pdf.unit || "Uncategorized"));
  const totalSize = pdfs.reduce((sum, pdf) => sum + (pdf.filesize || 0), 0);

  return {
    totalPDFs: pdfs.length,
    totalSubjects: subjects.size,
    totalUnits: units.size,
    totalSizeGB: (totalSize / 1024 / 1024 / 1024).toFixed(2),
  };
};
