/** The parts of the .NET runtime this site uses. */
interface Runtime {
  getAssemblyExports(assembly: string): Promise<unknown>;
}
interface Builder {
  withResourceLoader(load: (type: string, name: string, uri: string) => string | Promise<Response>): Builder;
  create(): Promise<Runtime>;
}
export const dotnet: Builder;
