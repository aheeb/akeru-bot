#pragma once

#include <react/renderer/components/T3MarkdownTextSpec/EventEmitters.h>
#include <react/renderer/components/T3MarkdownTextSpec/Props.h>
#include <react/renderer/components/view/ConcreteViewShadowNode.h>
#include <react/renderer/textlayoutmanager/TextLayoutManager.h>
#include <react/renderer/core/LayoutContext.h>
#include <react/renderer/core/ShadowNode.h>

#include <string>
#include <vector>

namespace facebook::react {

extern const char T3MarkdownTextComponentName[];

struct T3MarkdownTextParagraphStyleRange {
  size_t location;
  size_t length;
  Float firstLineHeadIndent;
  Float headIndent;
  Float paragraphSpacing;
};

struct T3MarkdownTextAttachmentRange {
  size_t location;
  size_t length;
  std::string imageUri;
};

inline Float T3MarkdownTextAttachmentSize(const T3MarkdownTextAttachmentRange &) {
  return 14;
}

inline Float T3MarkdownTextAttachmentBaselineOffset(
    const T3MarkdownTextAttachmentRange &) {
  return -2;
}

class T3MarkdownTextStateReal final {
 public:
  AttributedString attributedString;
  std::vector<T3MarkdownTextParagraphStyleRange> paragraphStyleRanges;
  std::vector<T3MarkdownTextAttachmentRange> attachmentRanges;
};

class T3MarkdownTextShadowNode final : public ConcreteViewShadowNode<
T3MarkdownTextComponentName,
T3MarkdownTextProps,
T3MarkdownTextEventEmitter,
T3MarkdownTextStateReal> {
public:
  using ConcreteViewShadowNode::ConcreteViewShadowNode;

  T3MarkdownTextShadowNode(
   const ShadowNode& sourceShadowNode,
   const ShadowNodeFragment& fragment
  );

  static ShadowNodeTraits BaseTraits() {
    auto traits = ConcreteViewShadowNode::BaseTraits();
    traits.set(ShadowNodeTraits::Trait::LeafYogaNode);
    traits.set(ShadowNodeTraits::Trait::MeasurableYogaNode);
    return traits;
  }

  void layout(LayoutContext layoutContext) override;

  Size measureContent(
      const LayoutContext& layoutContext,
      const LayoutConstraints& layoutConstraints) const override;

private:
  mutable AttributedString _attributedString;
  mutable std::vector<T3MarkdownTextParagraphStyleRange> _paragraphStyleRanges;
  mutable std::vector<T3MarkdownTextAttachmentRange> _attachmentRanges;
};
} // namespace facebook::React

#ifdef __OBJC__
#import <UIKit/UIKit.h>

namespace facebook::react {

/// Slants italic runs whose resolved font has no italic face. The app's DM Sans
/// ships upright only, so RN's font lookup falls back to the upright face.
/// Obliqueness is a draw-time skew that leaves glyph advances untouched, so the
/// shadow node's measurement and the view's drawing still wrap identically.
/// Both sides call this on the string converted from the same AttributedString.
inline void T3MarkdownTextApplySyntheticItalics(
    NSMutableAttributedString *nsAttributedString,
    const AttributedString &attributedString)
{
  NSUInteger location = 0;
  for (const auto &fragment : attributedString.getFragments()) {
    const NSUInteger length = [NSString stringWithUTF8String:fragment.string.c_str()].length;
    if (length > 0 && location + length <= nsAttributedString.length &&
        fragment.textAttributes.fontStyle == FontStyle::Italic) {
      UIFont *font = [nsAttributedString attribute:NSFontAttributeName
                                           atIndex:location
                                    effectiveRange:nil];
      if (font != nil &&
          (font.fontDescriptor.symbolicTraits & UIFontDescriptorTraitItalic) == 0) {
        [nsAttributedString addAttribute:NSObliquenessAttributeName
                                   value:@0.2
                                   range:NSMakeRange(location, length)];
      }
    }
    location += length;
  }
}

} // namespace facebook::react
#endif
