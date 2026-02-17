/**
 * Server-side TypeScript type checking utility
 *
 * Uses a hybrid CompilerHost approach:
 * - Project .ts/.tsx files: read from blob into memory (virtual files)
 * - lib.*.d.ts, @types/react, etc.: read from real filesystem (node_modules)
 * - Virtual project files mounted at {cwd}/__virtual__/{path} so TypeScript's
 *   module resolution walks up to {cwd}/node_modules/
 */
import ts from 'typescript';
import path from 'path';
import fs from 'fs';
import * as blob from '@/lib/storage';

export interface TscDiagnostic {
  file: string;
  line: number;
  column: number;
  message: string;
  severity: 'error' | 'warning';
  code: number;
}

export interface TscCheckResult {
  success: boolean;
  diagnostics: TscDiagnostic[];
  errorCount: number;
  warningCount: number;
  filesChecked: number;
}

export async function runTscCheck(
  projectId: string,
  version: number
): Promise<TscCheckResult> {
  // 1. List & read all .ts/.tsx files from blob
  const allFiles = await blob.listFiles(projectId, version);
  const tsFiles = allFiles.filter(
    (f) => (f.path.endsWith('.ts') || f.path.endsWith('.tsx')) && !f.path.startsWith('.mimo/')
  );

  if (tsFiles.length === 0) {
    return {
      success: true,
      diagnostics: [],
      errorCount: 0,
      warningCount: 0,
      filesChecked: 0,
    };
  }

  // Read file contents in parallel
  const virtualFiles = new Map<string, string>();
  const cwd = process.cwd();
  const virtualRoot = path.join(cwd, '__virtual__');

  await Promise.all(
    tsFiles.map(async (f) => {
      const content = await blob.readFile(projectId, version, f.path);
      if (content !== null) {
        const virtualPath = path.join(virtualRoot, f.path);
        virtualFiles.set(virtualPath, content);
      }
    })
  );

  // 2. Add a fallback globals.d.ts for unresolvable modules
  const globalsPath = path.join(virtualRoot, '__globals__.d.ts');
  virtualFiles.set(
    globalsPath,
    `// Fallback: allow importing unknown modules\ndeclare module '*';\n`
  );

  // 3. Compiler options
  const compilerOptions: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2020,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.ReactJSX,
    esModuleInterop: true,
    strict: true,
    skipLibCheck: true,
    noEmit: true,
    // Resolve types from the real node_modules
    typeRoots: [path.join(cwd, 'node_modules', '@types')],
    baseUrl: virtualRoot,
  };

  // 4. Create hybrid CompilerHost
  const defaultHost = ts.createCompilerHost(compilerOptions);

  const host: ts.CompilerHost = {
    ...defaultHost,

    getSourceFile(fileName, languageVersion, onError) {
      // Virtual files: serve from memory
      const virtualContent = virtualFiles.get(fileName);
      if (virtualContent !== undefined) {
        return ts.createSourceFile(fileName, virtualContent, languageVersion);
      }

      // Real filesystem: delegate to default host
      return defaultHost.getSourceFile(fileName, languageVersion, onError);
    },

    fileExists(fileName) {
      if (virtualFiles.has(fileName)) return true;
      return defaultHost.fileExists(fileName);
    },

    readFile(fileName) {
      const virtualContent = virtualFiles.get(fileName);
      if (virtualContent !== undefined) return virtualContent;
      return defaultHost.readFile(fileName);
    },

    getDefaultLibFileName: (options) => defaultHost.getDefaultLibFileName(options),

    writeFile: () => {
      // noEmit: true, never writes
    },

    getCurrentDirectory: () => cwd,

    getCanonicalFileName: defaultHost.getCanonicalFileName,
    useCaseSensitiveFileNames: () => defaultHost.useCaseSensitiveFileNames(),
    getNewLine: () => defaultHost.getNewLine(),

    directoryExists(dirName) {
      // Check if any virtual file is under this directory
      for (const vPath of virtualFiles.keys()) {
        if (vPath.startsWith(dirName + path.sep) || vPath.startsWith(dirName + '/')) {
          return true;
        }
      }
      return defaultHost.directoryExists?.(dirName) ?? false;
    },

    getDirectories(dirPath) {
      return defaultHost.getDirectories?.(dirPath) ?? [];
    },

    resolveModuleNameLiterals(moduleLiterals, containingFile, _redirectedReference, options) {
      return moduleLiterals.map((literal) => {
        const moduleName = literal.text;

        // For relative imports from virtual files, resolve relative to virtual root
        if (moduleName.startsWith('./') || moduleName.startsWith('../')) {
          const dir = path.dirname(containingFile);
          let resolved = path.resolve(dir, moduleName);

          // Try exact match, then with extensions
          const extensions = ['', '.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.tsx'];
          for (const ext of extensions) {
            const candidate = resolved + ext;
            if (virtualFiles.has(candidate)) {
              return {
                resolvedModule: {
                  resolvedFileName: candidate,
                  extension: candidate.endsWith('.tsx') ? ts.Extension.Tsx :
                    candidate.endsWith('.ts') ? ts.Extension.Ts :
                    candidate.endsWith('.jsx') ? ts.Extension.Jsx :
                    ts.Extension.Js,
                  isExternalLibraryImport: false,
                },
              };
            }
          }
        }

        // For non-relative imports, use default resolution (walks up to node_modules)
        const result = ts.resolveModuleName(moduleName, containingFile, options, host);
        return { resolvedModule: result.resolvedModule };
      });
    },
  };

  // 5. Create program & collect diagnostics
  const rootNames = Array.from(virtualFiles.keys());
  const program = ts.createProgram(rootNames, compilerOptions, host);

  const syntacticDiagnostics = program.getSyntacticDiagnostics();
  const semanticDiagnostics = program.getSemanticDiagnostics();
  const allDiagnostics = [...syntacticDiagnostics, ...semanticDiagnostics];

  // 6. Format diagnostics
  const diagnostics: TscDiagnostic[] = [];
  let errorCount = 0;
  let warningCount = 0;

  for (const diag of allDiagnostics) {
    // Skip diagnostics from non-virtual files (e.g., lib.d.ts)
    if (!diag.file || !virtualFiles.has(diag.file.fileName)) continue;

    const { line, character } = diag.file.getLineAndCharacterOfPosition(diag.start || 0);

    // Convert virtual path back to project-relative path
    const projectPath = diag.file.fileName.replace(virtualRoot + path.sep, '').replace(virtualRoot + '/', '');

    const severity = diag.category === ts.DiagnosticCategory.Error ? 'error' : 'warning';
    if (severity === 'error') errorCount++;
    else warningCount++;

    diagnostics.push({
      file: projectPath,
      line: line + 1,
      column: character + 1,
      message: ts.flattenDiagnosticMessageText(diag.messageText, '\n'),
      severity,
      code: diag.code,
    });
  }

  return {
    success: errorCount === 0,
    diagnostics,
    errorCount,
    warningCount,
    filesChecked: tsFiles.length,
  };
}
