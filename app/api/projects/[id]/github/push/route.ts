import { NextRequest, NextResponse } from 'next/server';
import { Octokit } from 'octokit';
import { db, projects, users } from '@/lib/db';
import { eq, and, isNull } from 'drizzle-orm';
import { getUserRole, isMaintainerOrAbove } from '@/lib/auth';
import { decrypt } from '@/lib/github/crypto';
import { listFiles } from '@/lib/storage';

export const maxDuration = 60;

const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.ico', '.bmp',
  '.mp3', '.wav', '.ogg', '.mp4', '.webm',
  '.woff', '.woff2', '.ttf', '.otf', '.eot',
  '.zip', '.gz', '.tar', '.pdf',
]);

function isBinaryFile(path: string): boolean {
  const ext = path.substring(path.lastIndexOf('.')).toLowerCase();
  return BINARY_EXTENSIONS.has(ext);
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const userInfo = await getUserRole();
  if (!userInfo) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { userId, role } = userInfo;
  const { id } = await params;

  // 1. Get project
  const project = isMaintainerOrAbove(role)
    ? await db.query.projects.findFirst({
        where: and(eq(projects.id, id), isNull(projects.deletedAt)),
      })
    : await db.query.projects.findFirst({
        where: and(eq(projects.id, id), eq(projects.userId, userId), isNull(projects.deletedAt)),
      });

  if (!project) {
    return NextResponse.json({ error: 'Project not found' }, { status: 404 });
  }

  if (!project.githubRepo) {
    return NextResponse.json({ error: 'Repository not configured' }, { status: 400 });
  }

  if (project.currentVersion === 0) {
    return NextResponse.json({ error: 'No files to push' }, { status: 400 });
  }

  // 2. Get user's GitHub token
  const user = await db.query.users.findFirst({
    where: eq(users.clerkId, userInfo.userId),
    columns: { githubTokenEncrypted: true, githubTokenIv: true },
  });

  if (!user?.githubTokenEncrypted || !user?.githubTokenIv) {
    return NextResponse.json({ error: 'GitHub not connected' }, { status: 400 });
  }

  let token: string;
  try {
    token = decrypt(user.githubTokenEncrypted, user.githubTokenIv);
  } catch {
    return NextResponse.json({ error: 'Token invalid or expired. Reconnect.' }, { status: 401 });
  }

  const [owner, repo] = project.githubRepo.split('/');
  const octokit = new Octokit({ auth: token });
  const version = project.currentVersion;

  try {
    // 3. List all project files
    const files = await listFiles(id, version);
    if (files.length === 0) {
      return NextResponse.json({ error: 'No files to push' }, { status: 400 });
    }

    // 4. Get default branch + HEAD
    let defaultBranch = 'main';
    let baseCommitSha: string | null = null;
    let baseTreeSha: string | null = null;

    try {
      const { data: repoData } = await octokit.rest.repos.get({ owner, repo });
      defaultBranch = repoData.default_branch;

      const { data: refData } = await octokit.rest.git.getRef({
        owner,
        repo,
        ref: `heads/${defaultBranch}`,
      });
      baseCommitSha = refData.object.sha;

      const { data: commitData } = await octokit.rest.git.getCommit({
        owner,
        repo,
        commit_sha: baseCommitSha,
      });
      baseTreeSha = commitData.tree.sha;
    } catch (err: unknown) {
      const status = (err as { status?: number })?.status;
      if (status === 409 || status === 404) {
        // Empty repo — no commits yet
        baseCommitSha = null;
        baseTreeSha = null;
      } else {
        throw err;
      }
    }

    // 5. Create blobs for each file (batched)
    const BATCH_SIZE = 10;
    const treeItems: { path: string; mode: '100644'; type: 'blob'; sha: string }[] = [];

    for (let i = 0; i < files.length; i += BATCH_SIZE) {
      const batch = files.slice(i, i + BATCH_SIZE);
      const results = await Promise.all(
        batch.map(async (file) => {
          const response = await fetch(file.url);
          let content: string;
          let encoding: 'utf-8' | 'base64';

          if (isBinaryFile(file.path)) {
            const arrayBuffer = await response.arrayBuffer();
            content = Buffer.from(arrayBuffer).toString('base64');
            encoding = 'base64';
          } else {
            content = await response.text();
            encoding = 'utf-8';
          }

          const { data: blob } = await octokit.rest.git.createBlob({
            owner,
            repo,
            content,
            encoding,
          });

          return {
            path: file.path,
            mode: '100644' as const,
            type: 'blob' as const,
            sha: blob.sha,
          };
        })
      );
      treeItems.push(...results);
    }

    // 6. Create tree
    const treeParams: Parameters<typeof octokit.rest.git.createTree>[0] = {
      owner,
      repo,
      tree: treeItems,
    };
    if (baseTreeSha) {
      treeParams.base_tree = baseTreeSha;
    }
    const { data: tree } = await octokit.rest.git.createTree(treeParams);

    // 7. Create commit
    const commitParams: Parameters<typeof octokit.rest.git.createCommit>[0] = {
      owner,
      repo,
      message: `Update from Mimo v${version}`,
      tree: tree.sha,
    };
    if (baseCommitSha) {
      commitParams.parents = [baseCommitSha];
    } else {
      commitParams.parents = [];
    }
    const { data: commit } = await octokit.rest.git.createCommit(commitParams);

    // 8. Update branch ref
    if (baseCommitSha) {
      await octokit.rest.git.updateRef({
        owner,
        repo,
        ref: `heads/${defaultBranch}`,
        sha: commit.sha,
      });
    } else {
      await octokit.rest.git.createRef({
        owner,
        repo,
        ref: `refs/heads/${defaultBranch}`,
        sha: commit.sha,
      });
    }

    // 9. Update DB
    await db
      .update(projects)
      .set({
        githubLastPushedVersion: version,
        githubLastPushedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(projects.id, id));

    return NextResponse.json({
      success: true,
      commitSha: commit.sha,
      commitUrl: `https://github.com/${owner}/${repo}/commit/${commit.sha}`,
      version,
    });
  } catch (err: unknown) {
    const status = (err as { status?: number })?.status;
    const message = (err as { message?: string })?.message;
    console.error('[github/push] Error:', status, message);

    if (status === 401) {
      return NextResponse.json({ error: 'Token invalid or expired. Reconnect.' }, { status: 401 });
    }
    if (status === 403) {
      return NextResponse.json({ error: 'No push permission.' }, { status: 403 });
    }
    if (status === 404) {
      return NextResponse.json({ error: 'Repository not found' }, { status: 404 });
    }

    return NextResponse.json({ error: 'Push failed' }, { status: 500 });
  }
}
