import * as vscode from 'vscode';
import {
    compileProject,
    type CompileResult,
    type ProjectConfig,
} from '@stc-toolchain/compiler';

const DEFAULT_INCLUDES = ['**/*.c', '**/*.h', '**/*.hpp', '**/*.inc', '**/*.lib'];

export interface CompiledWorkspace {
    workspaceFolder: vscode.WorkspaceFolder;
    config: Record<string, unknown>;
    result: CompileResult;
}

/**
 * 读取 stcide.json、按 includes/excludes 收集文件并编译。
 *
 * 构建和调试共用这一套流程。
 */
export async function compileWorkspace(configFile: vscode.Uri): Promise<CompiledWorkspace> {
    const workspaceFolder = vscode.workspace.getWorkspaceFolder(configFile);
    if (!workspaceFolder) {
        throw new Error('stcide.json 不在工作区内');
    }

    const decoder = new TextDecoder('utf-8');
    const text = decoder.decode(await vscode.workspace.fs.readFile(configFile));
    const config = JSON.parse(text) as Record<string, unknown>;

    const includes = Array.isArray(config.includes)
        ? config.includes.filter((item): item is string => typeof item === 'string')
        : DEFAULT_INCLUDES;
    const excludes = Array.isArray(config.excludes)
        ? config.excludes.filter((item): item is string => typeof item === 'string')
        : [];

    const sourceFileUris = [
        ...await vscode.workspace.findFiles(
            `{${includes.join(',')}}`,
            `{${excludes.join(',')}}`
        ),
    ];

    const files: NonNullable<ProjectConfig['files']> = [];
    for (const sourceFileUri of sourceFileUris) {
        files.push({
            path: vscode.workspace.asRelativePath(sourceFileUri, false),
            content: decoder.decode(await vscode.workspace.fs.readFile(sourceFileUri)),
        });
    }

    const project: ProjectConfig = { ...config, files };
    delete (project as Record<string, unknown>).includes;
    delete (project as Record<string, unknown>).excludes;

    return {
        workspaceFolder,
        config,
        result: compileProject(project),
    };
}
