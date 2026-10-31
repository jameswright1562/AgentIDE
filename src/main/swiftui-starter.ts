// A minimal, hand-written SwiftUI iOS app (no xcodegen/tuist needed): an .xcodeproj with one app
// target plus ContentView. The target uses a "synchronized folder" (objectVersion 77), so any .swift
// file the learner adds inside <Name>/ is compiled automatically — no project file edits to learn.

// Swift/Xcode need a plain identifier for the module and product name.
export function swiftAppName(raw: string): string {
  const words = raw.split(/[^A-Za-z0-9]+/).filter(Boolean)
  const name = words.map((w) => w[0].toUpperCase() + w.slice(1)).join('')
  return /^[A-Za-z]/.test(name) ? name : 'App' + name
}

// "MyFirstApp" -> struct MyFirstApp; "Notes" -> struct NotesApp.
const appStruct = (name: string) => (name.endsWith('App') ? name : name + 'App')

const APP_SWIFT = (name: string) => `import SwiftUI

// @main marks where the app starts. Every SwiftUI app has exactly one App.
@main
struct ${appStruct(name)}: App {
    var body: some Scene {
        WindowGroup {
            ContentView()
        }
    }
}
`

const CONTENT_SWIFT = `import SwiftUI

// A View describes what is on screen. SwiftUI re-draws it whenever its state changes.
struct ContentView: View {
    // @State is a value SwiftUI watches: change it and the screen updates.
    @State private var taps = 0

    var body: some View {
        VStack(spacing: 20) {
            Image(systemName: "hand.tap")
                .imageScale(.large)
                .font(.system(size: 48))
                .foregroundStyle(.tint)

            Text("Hello, SwiftUI!")
                .font(.title)

            Text("You tapped \\(taps) times")

            Button("Tap me") {
                taps += 1
                // print() shows up in AgentIDE's Run tab while the app is running.
                print("Tapped \\(taps) times")
            }
            .buttonStyle(.borderedProminent)
        }
        .padding()
        .onAppear {
            print("ContentView appeared")
        }
    }
}

// EXERCISE 1: Change the greeting text, press F5 and watch the Simulator update.
// EXERCISE 2: Add a second Button that sets \`taps\` back to 0.
// EXERCISE 3: Ask the tutor (⌘L) what \`VStack\` does, then try \`HStack\`.

#Preview {
    ContentView()
}
`

const README = (name: string) => `# ${name}

A SwiftUI iOS app, made by AgentIDE.

- **Run:** F5 (or the Run button) builds the app and starts it in the iOS Simulator.
  Pick the scheme and simulator device from the picker next to the Run button.
- **Console:** \`print(...)\` output appears in the Run tab. Build errors appear in Problems and as red squiggles.
- **Stop:** the square button in the Run tab closes the app.
- **Add code:** create a new \`.swift\` file inside the \`${name}/\` folder; it is built automatically.
- **Ask the tutor:** ⌘L
`

const GITIGNORE = `.build/
xcuserdata/
*.xcuserstate
.DS_Store
`

// 24-character hex ids, as Xcode writes them. Fixed, since each project has a single copy of each object.
const ID = {
  product: 'A10000000000000000000001',
  sourcesGroup: 'A10000000000000000000002',
  frameworksPhase: 'A10000000000000000000003',
  mainGroup: 'A10000000000000000000004',
  productsGroup: 'A10000000000000000000005',
  target: 'A10000000000000000000006',
  sourcesPhase: 'A10000000000000000000007',
  resourcesPhase: 'A10000000000000000000008',
  project: 'A10000000000000000000009',
  projectConfigs: 'A1000000000000000000000A',
  projectDebug: 'A1000000000000000000000B',
  projectRelease: 'A1000000000000000000000C',
  targetConfigs: 'A1000000000000000000000D',
  targetDebug: 'A1000000000000000000000E',
  targetRelease: 'A1000000000000000000000F'
}

function pbxproj(name: string): string {
  // Settings shared by the project's Debug and Release configurations.
  const common = `
				ALWAYS_SEARCH_USER_PATHS = NO;
				CLANG_ENABLE_MODULES = YES;
				CLANG_ENABLE_OBJC_ARC = YES;
				ENABLE_USER_SCRIPT_SANDBOXING = YES;
				IPHONEOS_DEPLOYMENT_TARGET = 18.0;
				SDKROOT = iphoneos;
				SWIFT_VERSION = 5.0;`
  // Settings for the app target.
  const target = `
				ASSETCATALOG_COMPILER_GENERATE_SWIFT_ASSET_SYMBOL_EXTENSIONS = YES;
				CODE_SIGN_STYLE = Automatic;
				CODE_SIGNING_ALLOWED = NO;
				CURRENT_PROJECT_VERSION = 1;
				ENABLE_PREVIEWS = YES;
				GENERATE_INFOPLIST_FILE = YES;
				INFOPLIST_KEY_UIApplicationSceneManifest_Generation = YES;
				INFOPLIST_KEY_UIApplicationSupportsIndirectInputEvents = YES;
				INFOPLIST_KEY_UILaunchScreen_Generation = YES;
				INFOPLIST_KEY_UISupportedInterfaceOrientations_iPad = "UIInterfaceOrientationPortrait UIInterfaceOrientationPortraitUpsideDown UIInterfaceOrientationLandscapeLeft UIInterfaceOrientationLandscapeRight";
				INFOPLIST_KEY_UISupportedInterfaceOrientations_iPhone = "UIInterfaceOrientationPortrait UIInterfaceOrientationLandscapeLeft UIInterfaceOrientationLandscapeRight";
				LD_RUNPATH_SEARCH_PATHS = (
					"$(inherited)",
					"@executable_path/Frameworks",
				);
				MARKETING_VERSION = 1.0;
				PRODUCT_BUNDLE_IDENTIFIER = com.agentide.${name};
				PRODUCT_NAME = "$(TARGET_NAME)";
				TARGETED_DEVICE_FAMILY = "1,2";`
  return `// !$*UTF8*$!
{
	archiveVersion = 1;
	classes = {
	};
	objectVersion = 77;
	objects = {

/* Begin PBXFileReference section */
		${ID.product} /* ${name}.app */ = {isa = PBXFileReference; explicitFileType = wrapper.application; includeInIndex = 0; path = ${name}.app; sourceTree = BUILT_PRODUCTS_DIR; };
/* End PBXFileReference section */

/* Begin PBXFileSystemSynchronizedRootGroup section */
		${ID.sourcesGroup} /* ${name} */ = {
			isa = PBXFileSystemSynchronizedRootGroup;
			path = ${name};
			sourceTree = "<group>";
		};
/* End PBXFileSystemSynchronizedRootGroup section */

/* Begin PBXFrameworksBuildPhase section */
		${ID.frameworksPhase} /* Frameworks */ = {
			isa = PBXFrameworksBuildPhase;
			buildActionMask = 2147483647;
			files = (
			);
			runOnlyForDeploymentPostprocessing = 0;
		};
/* End PBXFrameworksBuildPhase section */

/* Begin PBXGroup section */
		${ID.mainGroup} = {
			isa = PBXGroup;
			children = (
				${ID.sourcesGroup} /* ${name} */,
				${ID.productsGroup} /* Products */,
			);
			sourceTree = "<group>";
		};
		${ID.productsGroup} /* Products */ = {
			isa = PBXGroup;
			children = (
				${ID.product} /* ${name}.app */,
			);
			name = Products;
			sourceTree = "<group>";
		};
/* End PBXGroup section */

/* Begin PBXNativeTarget section */
		${ID.target} /* ${name} */ = {
			isa = PBXNativeTarget;
			buildConfigurationList = ${ID.targetConfigs} /* Build configuration list for PBXNativeTarget "${name}" */;
			buildPhases = (
				${ID.sourcesPhase} /* Sources */,
				${ID.frameworksPhase} /* Frameworks */,
				${ID.resourcesPhase} /* Resources */,
			);
			buildRules = (
			);
			dependencies = (
			);
			fileSystemSynchronizedGroups = (
				${ID.sourcesGroup} /* ${name} */,
			);
			name = ${name};
			packageProductDependencies = (
			);
			productName = ${name};
			productReference = ${ID.product} /* ${name}.app */;
			productType = "com.apple.product-type.application";
		};
/* End PBXNativeTarget section */

/* Begin PBXProject section */
		${ID.project} /* Project object */ = {
			isa = PBXProject;
			attributes = {
				BuildIndependentTargetsInParallel = 1;
				LastSwiftUpdateCheck = 1600;
				LastUpgradeCheck = 1600;
				TargetAttributes = {
					${ID.target} = {
						CreatedOnToolsVersion = 16.0;
					};
				};
			};
			buildConfigurationList = ${ID.projectConfigs} /* Build configuration list for PBXProject "${name}" */;
			developmentRegion = en;
			hasScannedForEncodings = 0;
			knownRegions = (
				en,
				Base,
			);
			mainGroup = ${ID.mainGroup};
			minimizedProjectReferenceProxies = 1;
			preferredProjectObjectVersion = 77;
			productRefGroup = ${ID.productsGroup} /* Products */;
			projectDirPath = "";
			projectRoot = "";
			targets = (
				${ID.target} /* ${name} */,
			);
		};
/* End PBXProject section */

/* Begin PBXResourcesBuildPhase section */
		${ID.resourcesPhase} /* Resources */ = {
			isa = PBXResourcesBuildPhase;
			buildActionMask = 2147483647;
			files = (
			);
			runOnlyForDeploymentPostprocessing = 0;
		};
/* End PBXResourcesBuildPhase section */

/* Begin PBXSourcesBuildPhase section */
		${ID.sourcesPhase} /* Sources */ = {
			isa = PBXSourcesBuildPhase;
			buildActionMask = 2147483647;
			files = (
			);
			runOnlyForDeploymentPostprocessing = 0;
		};
/* End PBXSourcesBuildPhase section */

/* Begin XCBuildConfiguration section */
		${ID.projectDebug} /* Debug */ = {
			isa = XCBuildConfiguration;
			buildSettings = {${common}
				DEBUG_INFORMATION_FORMAT = dwarf;
				ENABLE_TESTABILITY = YES;
				GCC_OPTIMIZATION_LEVEL = 0;
				ONLY_ACTIVE_ARCH = YES;
				SWIFT_ACTIVE_COMPILATION_CONDITIONS = "DEBUG $(inherited)";
				SWIFT_OPTIMIZATION_LEVEL = "-Onone";
			};
			name = Debug;
		};
		${ID.projectRelease} /* Release */ = {
			isa = XCBuildConfiguration;
			buildSettings = {${common}
				DEBUG_INFORMATION_FORMAT = "dwarf-with-dsym";
				SWIFT_COMPILATION_MODE = wholemodule;
				VALIDATE_PRODUCT = YES;
			};
			name = Release;
		};
		${ID.targetDebug} /* Debug */ = {
			isa = XCBuildConfiguration;
			buildSettings = {${target}
			};
			name = Debug;
		};
		${ID.targetRelease} /* Release */ = {
			isa = XCBuildConfiguration;
			buildSettings = {${target}
			};
			name = Release;
		};
/* End XCBuildConfiguration section */

/* Begin XCConfigurationList section */
		${ID.projectConfigs} /* Build configuration list for PBXProject "${name}" */ = {
			isa = XCConfigurationList;
			buildConfigurations = (
				${ID.projectDebug} /* Debug */,
				${ID.projectRelease} /* Release */,
			);
			defaultConfigurationIsVisible = 0;
			defaultConfigurationName = Release;
		};
		${ID.targetConfigs} /* Build configuration list for PBXNativeTarget "${name}" */ = {
			isa = XCConfigurationList;
			buildConfigurations = (
				${ID.targetDebug} /* Debug */,
				${ID.targetRelease} /* Release */,
			);
			defaultConfigurationIsVisible = 0;
			defaultConfigurationName = Release;
		};
/* End XCConfigurationList section */
	};
	rootObject = ${ID.project} /* Project object */;
}
`
}

// A shared scheme, so the project has a real one instead of an auto-created one; without it xcodebuild
// prints a "supported platforms ... is empty" warning on every build.
const scheme = (name: string) => `<?xml version="1.0" encoding="UTF-8"?>
<Scheme
   LastUpgradeVersion = "1600"
   version = "1.7">
   <BuildAction
      parallelizeBuildables = "YES"
      buildImplicitDependencies = "YES">
      <BuildActionEntries>
         <BuildActionEntry
            buildForTesting = "YES"
            buildForRunning = "YES"
            buildForProfiling = "YES"
            buildForArchiving = "YES"
            buildForAnalyzing = "YES">
            <BuildableReference
               BuildableIdentifier = "primary"
               BlueprintIdentifier = "${ID.target}"
               BuildableName = "${name}.app"
               BlueprintName = "${name}"
               ReferencedContainer = "container:${name}.xcodeproj">
            </BuildableReference>
         </BuildActionEntry>
      </BuildActionEntries>
   </BuildAction>
   <TestAction
      buildConfiguration = "Debug"
      selectedDebuggerIdentifier = "Xcode.DebuggerFoundation.Debugger.LLDB"
      selectedLauncherIdentifier = "Xcode.DebuggerFoundation.Launcher.LLDB"
      shouldUseLaunchSchemeArgsEnv = "YES">
   </TestAction>
   <LaunchAction
      buildConfiguration = "Debug"
      selectedDebuggerIdentifier = "Xcode.DebuggerFoundation.Debugger.LLDB"
      selectedLauncherIdentifier = "Xcode.DebuggerFoundation.Launcher.LLDB"
      launchStyle = "0"
      useCustomWorkingDirectory = "NO"
      ignoresPersistentStateOnLaunch = "NO"
      debugDocumentVersioning = "YES"
      debugServiceExtension = "internal"
      allowLocationSimulation = "YES">
      <BuildableProductRunnable
         runnableDebuggingMode = "0">
         <BuildableReference
            BuildableIdentifier = "primary"
            BlueprintIdentifier = "${ID.target}"
            BuildableName = "${name}.app"
            BlueprintName = "${name}"
            ReferencedContainer = "container:${name}.xcodeproj">
         </BuildableReference>
      </BuildableProductRunnable>
   </LaunchAction>
   <ProfileAction
      buildConfiguration = "Release"
      shouldUseLaunchSchemeArgsEnv = "YES"
      savedToolIdentifier = ""
      useCustomWorkingDirectory = "NO"
      debugDocumentVersioning = "YES">
   </ProfileAction>
   <AnalyzeAction
      buildConfiguration = "Debug">
   </AnalyzeAction>
   <ArchiveAction
      buildConfiguration = "Release"
      revealArchiveInOrganizer = "YES">
   </ArchiveAction>
</Scheme>
`

// Relative path -> file contents for a new app called `name` (already passed through swiftAppName).
export function swiftUIProjectFiles(name: string): Record<string, string> {
  return {
    'README.md': README(name),
    '.gitignore': GITIGNORE,
    [`${name}.xcodeproj/project.pbxproj`]: pbxproj(name),
    [`${name}/${appStruct(name)}.swift`]: APP_SWIFT(name),
    [`${name}.xcodeproj/xcshareddata/xcschemes/${name}.xcscheme`]: scheme(name),
    [`${name}/ContentView.swift`]: CONTENT_SWIFT
  }
}
