// Apply only the missing authenticated-route entry to a verified deployed server copy.
export const previousPrivateSessionRoutes = '/^\\/api\\/(auth|candidate|resumes|company-reviews|mobile|communities)(\\/|$)/';
export const fixedPrivateSessionRoutes = '/^\\/api\\/(auth|candidate|resumes|company-reviews|mobile|communities|walk-in-jobs)(\\/|$)/';
export function patchWalkInSessionRefresh(source) {
 const occurrences=source.split(previousPrivateSessionRoutes).length-1;
 if(occurrences===0&&source.split(fixedPrivateSessionRoutes).length-1===1)return source;
 if(occurrences!==1)throw Error('Private-session route block drifted; verify the complete current source before patching.');
 return source.replace(previousPrivateSessionRoutes,fixedPrivateSessionRoutes);
}
